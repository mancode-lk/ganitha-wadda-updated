import { afterEach, describe, expect, it, vi } from 'vitest';
import { accountProgressKey, EmbeddedHost, parseHostConfig } from '../../src/platform/hostBridge';

const config = { session: 'session_1234', native: false, hostOrigin: 'https://learn.example' };
const message = (type: string, payload = {}) => ({ source: 'ganitha-host', version: 1, session: config.session, type, ...payload });
afterEach(() => { vi.useRealTimers(); });

describe('embedded host protocol', () => {
  it('requires a valid nonce and exact HTTP origin, keeping standalone mode unchanged', () => {
    expect(parseHostConfig('')).toBeNull();
    expect(parseHostConfig('?embedded=1&session=session_1234&hostOrigin=https%3A%2F%2Flearn.example')).toEqual(config);
    expect(parseHostConfig('?embedded=1&session=session_1234&native=1')).toEqual({ ...config, native: true, hostOrigin: null });
    for (const query of ['?embedded=1', '?embedded=1&session=x&native=1', '?embedded=1&session=session_1234&hostOrigin=*', '?embedded=1&session=session_1234&hostOrigin=https://learn.example/path', '?embedded=1&session=session_1234&hostOrigin=javascript:alert(1)']) expect(() => parseHostConfig(query)).toThrow();
  });

  it('accepts init only from the expected parent, origin, version and session', async () => {
    const sent: unknown[] = [], host = new EmbeddedHost(config, m => sent.push(m));
    const ready = host.start();
    const init = message('init', { accountId: 'student-a', progress: { coins: 7 } });
    expect(host.receive(init, 'https://wrong.example', true)).toBe(false);
    expect(host.receive(init, config.hostOrigin, false)).toBe(false);
    expect(host.receive({ ...init, session: 'old-session' }, config.hostOrigin, true)).toBe(false);
    expect(host.receive({ ...init, version: 2 }, config.hostOrigin, true)).toBe(false);
    expect(host.receive(message('init', { accountId: '' }), config.hostOrigin, true)).toBe(false);
    expect(host.receive(JSON.stringify(init), config.hostOrigin, true)).toBe(true);
    expect(await ready).toEqual({ accountId: 'student-a', progress: { coins: 7 } });
    expect(host.receive(message('init', { accountId: 'student-b' }), config.hostOrigin, true)).toBe(false);
    expect(host.receive(message('init', { accountId: 'student-a', progress: { coins: 999 } }), config.hostOrigin, true)).toBe(true);
    expect((await host.start()).progress).toEqual({ coins: 7 });
    expect(sent).toEqual([{ source: 'ganitha-run', version: 1, session: config.session, type: 'ready' }]);
  });

  it('holds commands until init and delivers pause to late lifecycle subscribers', async () => {
    const host = new EmbeddedHost({ ...config, native: true, hostOrigin: null }, () => {});
    expect(host.receive(message('pause'))).toBe(false);
    host.receive(message('init', { accountId: 'student-a' }));
    await host.start();
    expect(host.receive(message('pause'))).toBe(true);
    const commands: string[] = [], off = host.onCommand(command => commands.push(command));
    expect(commands).toEqual(['pause']); expect(host.paused).toBe(true);
    host.receive(message('resume')); expect(host.paused).toBe(false);
    host.receive(message('exit')); expect(host.paused).toBe(true);
    expect(commands).toEqual(['pause', 'resume', 'exit']);
    off(); host.receive(message('resume')); expect(commands).toHaveLength(3);
  });

  it('retries ready and fails closed if the host never initializes', async () => {
    vi.useFakeTimers();
    const sent: Record<string, unknown>[] = [], host = new EmbeddedHost(config, m => sent.push(m));
    const failed = expect(host.start()).rejects.toThrow('reopen it from the app');
    await vi.advanceTimersByTimeAsync(15001); await failed;
    expect(sent.filter(m => m.type === 'ready').length).toBeGreaterThan(1);
    expect(sent.at(-1)).toMatchObject({ type: 'error', code: 'HOST_TIMEOUT' });
    expect(host.receive(message('init', { accountId: 'too-late' }), config.hostOrigin, true)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects oversized/malformed data and emits each finished run once', async () => {
    const sent: Record<string, unknown>[] = [], host = new EmbeddedHost(config, m => sent.push(m));
    expect(host.receive('x'.repeat(130000), config.hostOrigin, true)).toBe(false);
    expect(host.receive('{', config.hostOrigin, true)).toBe(false);
    host.receive(message('init', { accountId: 'student-a' }), config.hostOrigin, true);
    await host.start();
    const id = host.nextRunId(); expect(id).toBe('session_1234:1');
    host.result(id, 1, { score: 42 }, { coins: 4 }); host.result(id, 1, { score: 42 }, { coins: 4 });
    host.save({ coins: 4 }); host.exit();
    expect(sent.map(m => m.type)).toEqual(['result', 'progress', 'exit']);
  });

  it('separates guest and account keys without path/key collisions', () => {
    expect(accountProgressKey(null)).toBe('ganitha-run-progress');
    expect(accountProgressKey('a/b')).not.toBe(accountProgressKey('a%2Fb'));
    expect(accountProgressKey('a')).not.toBe(accountProgressKey('b'));
  });

  it('forwards native haptics only after init and while the host is active', () => {
    const sent: Record<string, unknown>[] = [];
    const host = new EmbeddedHost({ ...config, native: true, hostOrigin: null }, m => sent.push(m));
    host.haptic('tap'); expect(sent).toHaveLength(0);
    host.receive(message('init', { accountId: 'student-a', language: 'ta' }));
    host.haptic('success'); host.receive(message('pause')); host.haptic('error');
    host.receive(message('resume')); host.haptic('tap');
    expect(sent.map(m => m.kind)).toEqual(['success', 'tap']);
  });
});
