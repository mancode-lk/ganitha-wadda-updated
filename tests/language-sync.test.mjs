import test from 'node:test';
import assert from 'node:assert/strict';
import languageReducer, { setLanguage, bindLanguageAccount, languageLoaded, languageSaved, languageSyncFailed } from '../app/features/Languageselectionslice.js';
import { LanguageSynchronizer, languageSession } from '../app/i18n/languageSync.js';

function fixture({ load = async () => ({ language: 'si' }), save = async (_id, language) => ({ language }) } = {}) {
  let state = { auth: {}, user: {}, languageSelection: languageReducer(undefined, { type: 'init' }) };
  const actions = { loaded: languageLoaded, saved: languageSaved, failed: languageSyncFailed };
  const dispatch = action => { state = { ...state, languageSelection: languageReducer(state.languageSelection, action) }; };
  const sync = new LanguageSynchronizer({ read: () => languageSession(state), load, save, apply: (type, payload) => dispatch(actions[type](payload)) });
  return {
    sync, dispatch, get: () => state.languageSelection,
    login(id) { state = { ...state, auth: { token: `session-${id}` }, user: { user: { _id: id } } }; dispatch(bindLanguageAccount(id)); },
    logout() { state = { ...state, auth: {}, user: {} }; dispatch(bindLanguageAccount(null)); },
    restore(selection) { state = { ...state, languageSelection: JSON.parse(JSON.stringify(selection)) }; },
  };
}

test('English chosen before login is persisted to the account before any default-language GET', async () => {
  const calls = [];
  const f = fixture({ load: async () => { calls.push('GET'); return { language: 'si' }; }, save: async (id, language) => { calls.push({ id, language }); return { language }; } });
  f.dispatch(setLanguage({ language: 'en', accountId: null }));
  await f.sync.sync(); assert.deepEqual(calls, []);
  f.login('alice'); await f.sync.sync(); await f.sync.sync();
  assert.deepEqual(calls, [{ id: 'alice', language: 'en' }]);
  assert.equal(f.get().language, 'en'); assert.equal(f.get().pending, false);
});

test('an existing account preference loads when no explicit onboarding choice is pending', async () => {
  const f = fixture({ load: async id => { assert.equal(id, 'alice'); return { language: 'en' }; } });
  f.login('alice'); await f.sync.sync(); assert.equal(f.get().language, 'en');
});

test('a late server GET cannot overwrite a choice made while it was loading', async () => {
  let release;
  const f = fixture({ load: () => new Promise(resolve => { release = resolve; }) });
  f.login('alice'); const pending = f.sync.sync();
  f.dispatch(setLanguage('en')); f.sync.sync(); release({ language: 'si' }); await pending;
  assert.equal(f.get().language, 'en'); assert.equal(f.get().pending, false);
});

test('rapid choices serialize writes and an older acknowledgment cannot clear a newer choice', async () => {
  let release; const sent = [];
  const f = fixture({ save: async (_id, language) => { sent.push(language); if (sent.length === 1) return new Promise(resolve => { release = resolve; }); return { language }; } });
  f.dispatch(setLanguage('en')); f.login('alice'); const pending = f.sync.sync();
  f.dispatch(setLanguage('si')); f.sync.sync(); release({ language: 'en' }); await pending;
  assert.deepEqual(sent, ['en', 'si']); assert.equal(f.get().language, 'si'); assert.equal(f.get().pending, false);
});

test('offline choices survive persistence and retry without reverting the displayed language', async () => {
  let online = false;
  const f = fixture({ save: async (_id, language) => { if (!online) throw new Error('offline'); return { language }; } });
  f.dispatch(setLanguage('en')); f.login('alice'); await f.sync.sync();
  assert.equal(f.get().syncError, true); assert.equal(f.get().pending, true); assert.equal(f.get().language, 'en');
  f.restore(f.get()); online = true; await f.sync.sync();
  assert.equal(f.get().syncError, false); assert.equal(f.get().pending, false); assert.equal(f.get().language, 'en');
});

test('logout and account switching reject old responses and never copy pending account choices', async () => {
  let release; const writes = [];
  const f = fixture({ save: (id, language) => { writes.push(id); return new Promise(resolve => { release = resolve; }); }, load: async () => ({ language: 'si' }) });
  f.dispatch(setLanguage('en')); f.login('alice'); const pending = f.sync.sync();
  f.logout(); f.login('bob'); f.sync.sync(); release({ language: 'en' }); await pending;
  assert.deepEqual(writes, ['alice']); assert.equal(f.get().accountId, 'bob'); assert.equal(f.get().language, 'si');
  assert.equal(f.get().pending, false);
});

test('malformed server responses and unknown language choices cannot silently reset a preference', async () => {
  const f = fixture({ save: async () => ({ language: 'unknown' }) });
  f.dispatch(setLanguage('en')); f.login('alice'); f.dispatch(setLanguage('unsupported')); await f.sync.sync();
  assert.equal(f.get().language, 'en'); assert.equal(f.get().pending, true); assert.equal(f.get().syncError, true);
});

test('older persisted language-only state upgrades when a new onboarding choice is made', async () => {
  const f = fixture(); f.restore({ language: 'si' }); f.dispatch(setLanguage('en')); f.login('alice'); await f.sync.sync();
  assert.equal(f.get().language, 'en'); assert.equal(f.get().revision, 1); assert.equal(f.get().accountId, 'alice');
});
