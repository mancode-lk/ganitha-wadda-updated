import { afterEach, describe, expect, it, vi } from 'vitest';
import * as bridge from '../../src/platform/hostBridge';
import { DEFAULT_PROGRESS, loadProgress, saveProgress } from '../../src/data/progress';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('embedded account saves', () => {
  it('keeps guest and different students separate, with an optional authoritative host save', async () => {
    const values = new Map<string, string>([
      [bridge.accountProgressKey(null), JSON.stringify({ ...DEFAULT_PROGRESS, coins: 999 })],
      [bridge.accountProgressKey('alice'), JSON.stringify({ ...DEFAULT_PROGRESS, coins: 12 })],
    ]);
    vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) });
    const hostFor = (accountId: string, progress?: unknown, language?: string) => {
      const h = new bridge.EmbeddedHost({ session: 'test-session', native: true, hostOrigin: null }, () => {});
      h.receive({ source: 'ganitha-host', version: 1, session: 'test-session', type: 'init', accountId, progress, language });
      return h;
    };
    const lookup = vi.spyOn(bridge, 'embeddedHost').mockReturnValue(hostFor('alice', undefined, 'si'));
    const alice = await loadProgress(); expect(alice.coins).toBe(12); expect(alice.language).toBe('si');
    lookup.mockReturnValue(hostFor('bob'));
    const bob = await loadProgress(); expect(bob.coins).toBe(0);
    await saveProgress({ ...bob, coins: 5 });
    expect(JSON.parse(values.get(bridge.accountProgressKey('alice'))!).coins).toBe(12);
    expect(JSON.parse(values.get(bridge.accountProgressKey(null))!).coins).toBe(999);
    lookup.mockReturnValue(hostFor('bob', { ...DEFAULT_PROGRESS, coins: 8 }));
    expect((await loadProgress()).coins).toBe(8);
    expect(JSON.parse(values.get(bridge.accountProgressKey('bob'))!).coins).toBe(8);
  });
});
