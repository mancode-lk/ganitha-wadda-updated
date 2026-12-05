// Embedded-game boundary. Login credentials stay in the host; only an account ID and game save
// cross this bridge. A page has one immutable account/session, so logout must destroy the WebView.
export interface HostConfig { session: string; native: boolean; hostOrigin: string | null }
export interface HostInit { accountId: string; progress?: unknown; language?: 'en' | 'si' | 'ta' }
export type HostCommand = 'pause' | 'resume' | 'exit';
type Outgoing = Record<string, unknown> & { type: string };
const MAX_MESSAGE = 128 * 1024;

export function parseHostConfig(search: string): HostConfig | null {
  const query = new URLSearchParams(search);
  if (query.get('embedded') !== '1') return null;
  const session = query.get('session') ?? '';
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(session)) throw new Error('Invalid game session');
  if (query.get('native') === '1') return { session, native: true, hostOrigin: null };
  const origin = query.get('hostOrigin') ?? '';
  let url: URL;
  try { url = new URL(origin); } catch { throw new Error('Invalid host origin'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin || url.username || url.password) throw new Error('Invalid host origin');
  return { session, native: false, hostOrigin: origin };
}

export function accountProgressKey(accountId: string | null): string {
  return accountId === null ? 'ganitha-run-progress' : `ganitha-run-progress:account:${encodeURIComponent(accountId)}`;
}

function readMessage(raw: unknown): Record<string, unknown> | null {
  try {
    if (typeof raw === 'string') {
      if (raw.length > MAX_MESSAGE) return null;
      raw = JSON.parse(raw);
    } else if (JSON.stringify(raw)?.length > MAX_MESSAGE) return null;
    return raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
  } catch { return null; }
}

/** Injectable transport keeps validation, handshake and lifecycle rules unit-testable. */
export class EmbeddedHost {
  private init: HostInit | null = null;
  private resolveInit!: (init: HostInit) => void;
  private rejectInit!: (error: Error) => void;
  private readonly initialized = new Promise<HostInit>((resolve, reject) => { this.resolveInit = resolve; this.rejectInit = reject; });
  private started = false;
  private stopped = false;
  private retry: ReturnType<typeof setInterval> | null = null;
  private timeout: ReturnType<typeof setTimeout> | null = null;
  private readonly commands = new Set<(command: HostCommand) => void>();
  private readonly results = new Set<string>();
  private runCounter = 0;
  paused = false;

  constructor(readonly config: HostConfig, private readonly send: (message: Record<string, unknown>) => void) {}

  get accountId(): string | null { return this.init?.accountId ?? null; }

  private emit(message: Outgoing): void {
    this.send({ ...message, source: 'ganitha-run', version: 1, session: this.config.session });
  }

  start(): Promise<HostInit> {
    if (this.init) return this.initialized;
    if (!this.started) {
      this.started = true;
      this.retry = setInterval(() => this.emit({ type: 'ready' }), 500);
      this.timeout = setTimeout(() => {
        this.stopHandshake(); this.stopped = true;
        this.emit({ type: 'error', code: 'HOST_TIMEOUT' });
        this.rejectInit(new Error('The game could not connect to your account. Please reopen it from the app.'));
      }, 15000);
      this.emit({ type: 'ready' });
    }
    return this.initialized;
  }

  private stopHandshake(): void {
    if (this.retry !== null) clearInterval(this.retry);
    if (this.timeout !== null) clearTimeout(this.timeout);
    this.retry = this.timeout = null;
  }

  /** Native calls this through an injected function; iframe calls also prove sender and origin. */
  receive(raw: unknown, origin?: string, isParent = false): boolean {
    if (this.stopped || (!this.config.native && (!isParent || origin !== this.config.hostOrigin))) return false;
    const m = readMessage(raw);
    if (!m || m.source !== 'ganitha-host' || m.version !== 1 || m.session !== this.config.session) return false;
    if (m.type === 'init') {
      if (this.init) return m.accountId === this.init.accountId; // Duplicate ready/init never resets a running save.
      if (typeof m.accountId !== 'string' || !m.accountId.trim() || m.accountId.length > 128 || /[\u0000-\u001f\u007f]/.test(m.accountId)) return false;
      if (m.language !== undefined && !['en', 'si', 'ta'].includes(String(m.language))) return false;
      this.init = { accountId: m.accountId, ...(m.progress !== undefined && m.progress !== null ? { progress: m.progress } : {}), ...(m.language !== undefined ? { language: m.language as HostInit['language'] } : {}) };
      this.stopHandshake(); this.resolveInit(this.init);
      return true;
    }
    if (!this.init || !['pause', 'resume', 'exit'].includes(String(m.type))) return false;
    const command = m.type as HostCommand;
    this.paused = command !== 'resume';
    for (const handler of this.commands) handler(command);
    return true;
  }

  onCommand(handler: (command: HostCommand) => void): () => void {
    this.commands.add(handler);
    if (this.paused) handler('pause');
    return () => { this.commands.delete(handler); };
  }

  save(progress: unknown): void { if (this.init) this.emit({ type: 'progress', progress }); }
  haptic(kind: 'tap' | 'success' | 'error'): void { if (this.init && this.config.native && !this.paused) this.emit({ type: 'haptic', kind }); }
  nextRunId(): string { return `${this.config.session}:${++this.runCounter}`; }
  result(runId: string, levelNumber: number, result: unknown, progress: unknown): void {
    if (!this.init || this.results.has(runId)) return;
    this.results.add(runId);
    this.emit({ type: 'result', runId, levelNumber, result, progress });
  }
  exit(): void { this.paused = true; this.emit({ type: 'exit' }); }
}

type HostWindow = Window & {
  ReactNativeWebView?: { postMessage(message: string): void };
  __ganithaHostReceive?: (message: unknown) => boolean;
};
let host: EmbeddedHost | null | undefined;

export function isEmbeddedGame(): boolean {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('embedded') === '1';
}

export function embeddedHost(): EmbeddedHost | null {
  if (typeof window === 'undefined') return null;
  if (host !== undefined) return host;
  const config = parseHostConfig(window.location.search);
  if (!config) return host = null;
  const w = window as HostWindow;
  if (config.native && typeof w.ReactNativeWebView?.postMessage !== 'function') throw new Error('Native game host unavailable');
  if (!config.native && window.parent === window) throw new Error('Open the game inside the app');
  host = new EmbeddedHost(config, message => {
    if (config.native) w.ReactNativeWebView!.postMessage(JSON.stringify(message));
    else window.parent.postMessage(message, config.hostOrigin!);
  });
  if (config.native) w.__ganithaHostReceive = message => host!.receive(message);
  else window.addEventListener('message', event => { host!.receive(event.data, event.origin, event.source === window.parent); });
  return host;
}
