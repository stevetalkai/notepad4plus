import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocaleStore, LOCALE_STORAGE_KEY, matchLocale, resolveSystemLocale, SUPPORTED_LOCALES } from './localeStore.js';

function storage(initial) {
  let saved = initial;
  const writes = [];
  return { getItem: () => saved, setItem(key, value) { writes.push([key, value]); saved = value; }, writes };
}

test('script window follows the owner language without overwriting the saved preference', () => {
  const mock = storage(null), store = createLocaleStore({ storage: mock, languages: ['en'] });
  let updates = 0;
  store.subscribeLocale(() => updates++);
  store.setSessionLocale('ja'); store.setSessionLocale('ja');
  assert.equal(store.getLocale(), 'ja'); assert.equal(store.getLocalePreference(), 'system');
  assert.equal(updates, 1); assert.deepEqual(mock.writes, []);
});

test('system selection matches supported system preferences in order and falls back to English', () => {
  assert.equal(resolveSystemLocale(['fi-FI', 'de-DE', 'en']), 'de');
  assert.equal(resolveSystemLocale(['zh-Hans-CN', 'en']), 'zh-Hans');
  assert.equal(resolveSystemLocale(['pt-BR', 'en']), 'pt-BR');
  assert.equal(resolveSystemLocale(['zh-TW', 'pt-PT', 'en-US']), 'en');
  assert.equal(resolveSystemLocale(['unknown']), 'en');
  assert.equal(resolveSystemLocale(undefined), 'en');
  assert.equal(matchLocale('zh_CN'), 'zh-Hans');
  assert.equal(matchLocale('ZH-hans'), 'zh-Hans');
  assert.equal(matchLocale('pt'), 'pt-BR');
  assert.equal(matchLocale('en-GB'), 'en');
  assert.equal(matchLocale(5), null);
  for (const { id } of SUPPORTED_LOCALES) assert.equal(matchLocale(id), id);
});

test('initializing a store reads an explicit language but never writes settings', () => {
  const mock = storage('ja');
  const store = createLocaleStore({ storage: mock, languages: ['de'] });
  assert.equal(store.getLocale(), 'ja');
  assert.equal(store.getLocalePreference(), 'ja');
  assert.deepEqual(mock.writes, []);
  for (const value of [null, '', 'unknown', '{broken']) {
    const invalid = storage(value);
    const fresh = createLocaleStore({ storage: invalid, languages: ['fr-FR'] });
    assert.equal(fresh.getLocale(), 'fr');
    assert.equal(fresh.getLocalePreference(), 'system');
    assert.deepEqual(invalid.writes, []);
  }
});

test('changing the language publishes a stable snapshot and persists only the preference', () => {
  const mock = storage(null), store = createLocaleStore({ storage: mock, languages: ['en'] });
  const initial = store.getSnapshot();
  const snapshots = [];
  const unsubscribe = store.subscribeLocale(() => snapshots.push(store.getSnapshot()));
  store.setLocale('de-DE');
  assert.equal(store.getLocale(), 'de');
  assert.equal(store.getLocalePreference(), 'de');
  assert.equal(snapshots.length, 1);
  assert.notEqual(initial, store.getSnapshot());
  assert.equal(store.getSnapshot(), store.getSnapshot());
  assert.equal(Object.isFrozen(store.getSnapshot()), true);
  store.setLocale('de');
  assert.equal(snapshots.length, 1);
  assert.deepEqual(mock.writes, [[LOCALE_STORAGE_KEY, 'de'], [LOCALE_STORAGE_KEY, 'de']]);
  unsubscribe();
  store.setLocale('it');
  assert.equal(snapshots.length, 1);
});

test('switching from system to the same language still publishes the changed preference', () => {
  let languages = ['sv-SE'];
  const store = createLocaleStore({ languages: () => languages });
  let updates = 0;
  store.subscribeLocale(() => updates++);
  store.setLocale('sv');
  assert.equal(updates, 1);
  languages = ['ko-KR'];
  store.refreshSystemLocale();
  assert.equal(store.getLocale(), 'sv');
  store.setLocale('system');
  assert.equal(store.getLocale(), 'ko');
  assert.equal(store.getLocalePreference(), 'system');
  assert.equal(updates, 2);
  languages = ['ja-JP'];
  store.refreshSystemLocale();
  assert.equal(store.getLocale(), 'ja');
  assert.equal(updates, 3);
});

test('unreadable storage, failed writes and failed system reads retain a usable session', () => {
  const store = createLocaleStore({
    storage: { getItem() { throw Error('denied'); }, setItem() { throw Error('full'); } },
    languages() { throw Error('unavailable'); },
  });
  assert.equal(store.getLocale(), 'en');
  assert.equal(store.setLocale('ru'), 'ru');
  assert.equal(store.getLocalePreference(), 'ru');
  assert.equal(store.setLocale('system'), 'en');
});

test('unsupported choices neither publish a new snapshot nor overwrite the stored preference', () => {
  const mock = storage('fr'), store = createLocaleStore({ storage: mock });
  const snapshot = store.getSnapshot();
  assert.throws(() => store.setLocale('unknown'), RangeError);
  assert.equal(store.getSnapshot(), snapshot);
  assert.deepEqual(mock.writes, []);
});
