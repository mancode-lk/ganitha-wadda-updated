// The host owns authentication. Tokens never enter the game URL, iframe, or bridge messages.
export const cacheKey = id => `ganitha-run:account:${id}:v1`;
const accountStores = new WeakMap();
/** Keep one writer per account across screen retries and navigation remounts. */
export function gamePersistenceFor(options) {
  let stores = accountStores.get(options.storage);
  if (!stores) { stores = new Map(); accountStores.set(options.storage, stores); }
  const key = `${options.apiUrl}|${options.accountId}`;
  let actor = stores.get(key);
  if (!actor) { actor = new GamePersistence(options); stores.set(key, actor); }
  else { actor.token = options.token; actor.onStatus = options.onStatus || (() => {}); if (options.fetcher) actor.fetcher = options.fetcher; }
  return actor;
}
const counts = ['coins', 'unlocked'];
const stats = ['runs', 'wins', 'questions', 'correct', 'bestCombo', 'perfectRuns'];
const max = (a, b) => Math.max(Number.isFinite(a) ? a : 0, Number.isFinite(b) ? b : 0);
export function mergeProgress(remote, local) {
  if (!remote) return local || null;
  if (!local) return remote;
  const merged = { ...remote, ...local, stars: {}, bestScore: {}, stats: { ...remote.stats, ...local.stats, ops: {}, powerUps: {} } };
  for (const field of counts) merged[field] = max(remote[field], local[field]);
  for (const field of ['stars', 'bestScore']) for (let level = 1; level <= 50; level++) {
    const value = max(remote[field]?.[level], local[field]?.[level]);
    if (value) merged[field][level] = value;
  }
  for (const field of stats) merged.stats[field] = max(remote.stats?.[field], local.stats?.[field]);
  for (const op of ['add', 'sub', 'mul', 'div']) {
    merged.stats.ops[op] = { asked: max(remote.stats?.ops?.[op]?.asked, local.stats?.ops?.[op]?.asked), correct: max(remote.stats?.ops?.[op]?.correct, local.stats?.ops?.[op]?.correct) };
  }
  for (const field of ['shield', 'book', 'saves']) merged.stats.powerUps[field] = max(remote.stats?.powerUps?.[field], local.stats?.powerUps?.[field]);
  return merged;
}

export function gameAddress(base, session, native, hostOrigin) {
  const url = new URL(base);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid game address');
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  url.search = '';
  url.hash = '';
  url.searchParams.set('embedded', '1');
  url.searchParams.set('session', session);
  if (native) url.searchParams.set('native', '1');
  else url.searchParams.set('hostOrigin', hostOrigin);
  return url;
}

export function readGameMessage(raw, session) {
  try {
    if (typeof raw === 'string' && raw.length > 128 * 1024) return null;
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!data || typeof data !== 'object' || data.source !== 'ganitha-run' || data.version !== 1 || data.session !== session) return null;
    if (!['ready', 'progress', 'result', 'exit', 'error', 'haptic'].includes(data.type)) return null;
    if (['progress', 'result'].includes(data.type) && (!data.progress || data.progress.version !== 2)) return null;
    if (data.type === 'result' && (typeof data.runId !== 'string' || data.runId.length > 160 || !Number.isInteger(data.levelNumber) || data.levelNumber < 1 || data.levelNumber > 50 || !data.result)) return null;
    return data;
  } catch { return null; }
}

// Every save is durable locally before networking. One writer drains the outbox in order;
// a failed request leaves its work on disk for the next retry, including after app restart.
export class GamePersistence {
  constructor({ accountId, token, apiUrl, storage, fetcher = (...args) => globalThis.fetch(...args), onStatus = () => {} }) {
    Object.assign(this, { accountId, token, apiUrl, storage, fetcher, onStatus });
    this.state = { progress: null, pending: [], rejected: [], dirty: false };
    this.disk = Promise.resolve();
    this.flight = null;
    this.revision = 0;
    this.loaded = false;
    this.loading = null;
  }
  async request(path, method = 'GET', body) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await this.fetcher(`${this.apiUrl}/api/game/${path}`, {
        method, signal: controller.signal, headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!response.ok) {
        const error = new Error(response.status === 401 || response.status === 403 ? 'Please sign in again to save your game.' : 'Your game is saved on this device. Cloud save will retry.');
        error.status = response.status;
        throw error;
      }
      return await response.json();
    } finally { clearTimeout(timeout); }
  }
  persist() {
    const snapshot = JSON.stringify(this.state);
    this.disk = this.disk.catch(() => {}).then(() => this.storage.setItem(cacheKey(this.accountId), snapshot));
    return this.disk;
  }
  async load() {
    if (this.loading) return this.loading;
    this.loading = this.loadState().finally(() => { this.loading = null; });
    return this.loading;
  }
  async loadState() {
    if (!this.loaded) {
    try {
      const saved = JSON.parse(await this.storage.getItem(cacheKey(this.accountId)) || 'null');
      if (saved?.progress?.version === 2) this.state = { progress: saved.progress, pending: Array.isArray(saved.pending) ? saved.pending : [], rejected: Array.isArray(saved.rejected) ? saved.rejected : [], dirty: saved.dirty === true };
    } catch { /* A damaged cache must not prevent loading a valid server save. */ }
    this.loaded = true;
    }
    try {
      const cloud = await this.request('progress');
      this.state.progress = mergeProgress(cloud.progress, this.state.progress);
      await this.persist();
      this.onStatus('saved');
    } catch (error) {
      if (error.status === 401 || error.status === 403) throw error;
      this.onStatus('offline');
    }
    return this.state.progress;
  }
  async save(progress, result) {
    this.loaded = true;
    this.state.progress = mergeProgress(this.state.progress, progress);
    this.state.dirty = true;
    this.revision++;
    if (result && !this.state.pending.some(item => item.runId === result.runId)) {
      this.state.pending.push({ runId: result.runId, levelNumber: result.levelNumber, result: result.result, progress: result.progress });
    }
    await this.persist();
    return this.flush();
  }
  flush() {
    if (this.flight) return this.flight;
    this.flight = this.drain().catch(error => { this.onStatus(error.status === 401 || error.status === 403 ? 'auth' : 'offline'); }).finally(() => { this.flight = null; });
    return this.flight;
  }
  async drain() {
    await this.disk;
    while (this.state.pending.length || this.state.dirty) {
      while (this.state.pending.length) {
      const item = this.state.pending[0];
      let response;
      try { response = await this.request('results', 'POST', item); }
      catch (error) {
        // Preserve incompatible results for recovery without blocking newer valid saves forever.
        if (![400, 409, 413, 422].includes(error.status)) throw error;
        this.state.rejected.push({ ...item, status: error.status });
        this.state.pending.shift();
        await this.persist();
        continue;
      }
      this.state.pending = this.state.pending.filter(other => other.runId !== item.runId);
      this.state.progress = mergeProgress(response.progress, this.state.progress);
      await this.persist();
      }
      if (this.state.dirty) {
      const revision = this.revision;
      const response = await this.request('progress', 'PUT', { progress: this.state.progress });
      this.state.progress = mergeProgress(response.progress, this.state.progress);
      if (revision === this.revision) this.state.dirty = false;
      await this.persist();
      }
    }
    this.onStatus(this.state.rejected.length ? 'review' : 'saved');
  }
}
