import test from 'node:test';
import assert from 'node:assert/strict';
import { GamePersistence, gamePersistenceFor, cacheKey, gameAddress, readGameMessage, mergeProgress } from '../app/game/session.js';
const progress = (coins = 0) => ({ version: 2, runner: 'navi', coins, unlocked: 1, stars: {}, bestScore: {}, stats: { runs: 0, wins: 0, questions: 0, correct: 0, bestCombo: 0, perfectRuns: 0, ops: {}, powerUps: {} } });
function storage() { const records = new Map(); return { records, getItem: async key => records.get(key) ?? null, setItem: async (key, value) => records.set(key, value) }; }
test('default network transport preserves the browser fetch receiver', async t => {
  t.mock.method(globalThis, 'fetch', async function () {
    assert.equal(this, globalThis);
    return { ok: true, json: async () => ({ progress: progress(7) }) };
  });
  const saves = new GamePersistence({ accountId: 'browser', token: 'test', apiUrl: 'http://local', storage: storage() });
  assert.equal((await saves.load()).coins, 7);
});
test('bridge rejects wrong sessions, unrelated messages and malformed results', () => {
  const message = { source: 'ganitha-run', version: 1, session: 'test', type: 'ready' };
  assert.equal(readGameMessage(message, 'other'), null);
  assert.equal(readGameMessage({ ...message, source: 'third-party' }, 'test'), null);
  assert.equal(readGameMessage({ ...message, type: 'result', progress: progress() }, 'test'), null);
  assert.equal(readGameMessage(JSON.stringify(message), 'test').type, 'ready');
});
test('embedded address has no tokens and always has a directory base', () => {
  const address = gameAddress('http://127.0.0.1:8080/games/ganitha-run?token=discard', 'test', false, 'http://127.0.0.1:8081');
  assert.equal(address.pathname, '/games/ganitha-run/');
  assert.equal(address.searchParams.has('token'), false);
  assert.equal(address.searchParams.get('hostOrigin'), 'http://127.0.0.1:8081');
  assert.throws(() => gameAddress('https://user:secret@example.com/game', 'test', true));
});
test('different accounts cannot load each other’s device save', async () => {
  const disk = storage(); await disk.setItem(cacheKey('alice'), JSON.stringify({ progress: progress(42), pending: [], dirty: true }));
  const fail = async () => { throw new Error('offline'); };
  const alice = new GamePersistence({ accountId: 'alice', storage: disk, fetcher: fail });
  const bob = new GamePersistence({ accountId: 'bob', storage: disk, fetcher: fail });
  assert.equal((await alice.load()).coins, 42); assert.equal(await bob.load(), null);
});
test('offline results survive restart and retry with the exact idempotency payload', async () => {
  const disk = storage(), sent = [], result = { runId: 's:1', levelNumber: 1, result: { stars: 2 }, progress: progress(12) };
  const options = { accountId: 'alice', token: 'private', apiUrl: 'http://local', storage: disk };
  const first = new GamePersistence({ ...options, fetcher: async () => { throw new Error('offline'); } });
  await first.save(result.progress, result);
  assert.equal(JSON.parse(await disk.getItem(cacheKey('alice'))).pending.length, 1);
  const next = new GamePersistence({ ...options, fetcher: async (url, init) => { if (init.body) sent.push({ url, body: JSON.parse(init.body) }); return { ok: true, json: async () => ({ progress: progress(12) }) }; } });
  await next.load(); await next.flush();
  assert.deepEqual(sent.find(item => item.url.endsWith('/results')).body, result);
  const saved = JSON.parse(await disk.getItem(cacheKey('alice')));
  assert.equal(saved.pending.length, 0); assert.equal(saved.dirty, false);
  assert.equal(JSON.stringify(saved).includes('private'), false);
});
test('new saves arriving during a request are drained without being marked clean too soon', async () => {
  let release, started;
  const holding = new Promise(resolve => { release = resolve; }), began = new Promise(resolve => { started = resolve; });
  const bodies = [], disk = storage();
  const saves = new GamePersistence({ accountId: 'a', storage: disk, fetcher: async (_url, init) => {
    const body = JSON.parse(init.body); bodies.push(body); if (bodies.length === 1) { started(); await holding; }
    return { ok: true, json: async () => ({ progress: body.progress }) };
  } });
  const first = saves.save(progress(1)); await began;
  const second = saves.save(progress(2)); release(); await Promise.all([first, second]);
  assert.equal(bodies.at(-1).progress.coins, 2); assert.equal(saves.state.dirty, false);
});
test('cloud merge preserves earned progress while keeping the latest preferences', () => {
  const cloud = { ...progress(99), runner: 'navi', stars: { 1: 3 }, unlocked: 2 };
  const local = { ...progress(12), runner: 'kavi', stars: { 1: 1, 2: 2 }, unlocked: 3 };
  const merged = mergeProgress(cloud, local);
  assert.equal(merged.runner, 'kavi'); assert.equal(merged.coins, 99); assert.equal(merged.unlocked, 3);
  assert.deepEqual(merged.stars, { 1: 3, 2: 2 });
});
test('an incompatible old result is retained without blocking newer progress', async () => {
  const disk = storage(), sent = [];
  const saves = new GamePersistence({ accountId: 'a', storage: disk, fetcher: async (url, init) => {
    sent.push(url);
    return url.endsWith('/results') ? { ok: false, status: 409 } : { ok: true, json: async () => ({ progress: JSON.parse(init.body).progress }) };
  } });
  await saves.save(progress(5), { runId: 'old:1', levelNumber: 1, result: {}, progress: progress(5) });
  assert.equal(saves.state.pending.length, 0); assert.equal(saves.state.rejected.length, 1);
  assert.equal(saves.state.rejected[0].runId, 'old:1'); assert.equal(saves.state.dirty, false);
  assert.ok(sent.some(url => url.endsWith('/progress')));
});
test('retry and remount share the writer so an old request cannot erase a newer save', async () => {
  const disk = storage(); let release, began;
  const held = new Promise(resolve => { release = resolve; }), started = new Promise(resolve => { began = resolve; });
  let requests = 0;
  const options = { accountId: 'alice', apiUrl: 'http://local', storage: disk, fetcher: async (_url, init) => {
    const body = JSON.parse(init.body);
    if (++requests === 1) { began(); await held; }
    return { ok: true, json: async () => ({ progress: body.progress }) };
  } };
  const oldScreen = gamePersistenceFor(options);
  const first = oldScreen.save(progress(1)); await started;
  const newScreen = gamePersistenceFor(options);
  assert.equal(newScreen, oldScreen);
  const second = newScreen.save(progress(2), { runId: 'new:run1', levelNumber: 1, result: {}, progress: progress(2) });
  release(); await Promise.all([first, second]);
  const saved = JSON.parse(await disk.getItem(cacheKey('alice')));
  assert.equal(saved.progress.coins, 2); assert.equal(saved.pending.length, 0); assert.equal(saved.dirty, false);
});
