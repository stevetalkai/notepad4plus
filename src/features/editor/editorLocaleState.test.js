import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocaleStore } from '../../i18n/localeStore.js';
import { EDITOR_MESSAGE_COUNT, createEditorLocaleInitializer, validateEditorMessages } from './editorLocaleState.js';

const messages = (prefix = 'English') => Array.from({ length: EDITOR_MESSAGE_COUNT }, (_, index) => `${prefix} ${index}`);
function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

test('validated message arrays are independent and immutable, including null and missing English fallbacks', () => {
  assert.equal(EDITOR_MESSAGE_COUNT, 2033);
  const english = messages();
  const translated = messages('translated');
  translated[4] = null;
  translated[5] = undefined;
  const validated = validateEditorMessages(translated, english);
  assert.equal(validated[4], english[4]);
  assert.equal(validated[5], english[5]);
  assert.equal(validated[6], 'translated 6');
  assert.equal(Object.isFrozen(validated), true);
  assert.notEqual(validated, translated);
  assert.throws(() => { validated[6] = 'changed'; }, TypeError);
  translated[6] = 'changed source';
  english[4] = 'changed fallback';
  assert.equal(validated[6], 'translated 6');
  assert.equal(validated[4], 'English 4');
});

test('incompatible counts and non-string message values are rejected without modifying the source', () => {
  for (const input of [null, {}, 'messages', messages().slice(1), [...messages(), 'extra']]) {
    assert.throws(() => validateEditorMessages(input), /incompatible message count/);
  }
  for (const value of [null, undefined, 42, false, {}, []]) {
    const input = messages();
    input[17] = value;
    assert.throws(() => validateEditorMessages(input), /Invalid editor message at 17/);
    assert.equal(input[17], value);
  }
  const withNull = messages();
  withNull[17] = null;
  assert.throws(() => validateEditorMessages(withNull, []), /Invalid editor message at 17/);
  assert.equal(validateEditorMessages(messages().map(() => ''))[0], '');
});

test('English messages with sparse slots are rejected and selected sparse slots use the validated fallback', () => {
  assert.throws(() => validateEditorMessages(new Array(EDITOR_MESSAGE_COUNT)), /Invalid editor message at 0/);
  const partial = messages('translated');
  delete partial[100];
  assert.equal(validateEditorMessages(partial, messages())[100], 'English 100');
});

test('delayed initialization loads and validates English before requesting a selected locale, then publishes atomically', async () => {
  const english = deferred(), french = deferred();
  const calls = [];
  const original = Object.freeze(['existing messages']);
  const target = { _VSCODE_NLS_MESSAGES: original, _VSCODE_NLS_LANGUAGE: 'existing' };
  const initializer = createEditorLocaleInitializer({ target, loaders: {
    en: () => { calls.push('en'); return english.promise; },
    fr: () => { calls.push('fr'); return french.promise; },
  } });
  const initial = initializer.getState();
  assert.deepEqual(initial, { initialized: false, appliedLocale: 'en', requestedLocale: null, loadFailed: false });
  const pending = initializer.initialize('fr-FR');
  assert.deepEqual(calls, ['en']);
  assert.equal(initializer.getState(), initial);
  assert.equal(target._VSCODE_NLS_MESSAGES, original);
  english.resolve(messages());
  await Promise.resolve();
  assert.deepEqual(calls, ['en', 'fr']);
  assert.equal(initializer.getState(), initial);
  assert.equal(target._VSCODE_NLS_LANGUAGE, 'existing');
  french.resolve(messages('French'));
  const ready = await pending;
  assert.deepEqual(ready, { initialized: true, requestedLocale: 'fr', appliedLocale: 'fr', loadFailed: false });
  assert.equal(initializer.getState(), ready);
  assert.equal(Object.isFrozen(ready), true);
  assert.equal(Object.isFrozen(target._VSCODE_NLS_MESSAGES), true);
  assert.equal(target._VSCODE_NLS_MESSAGES[0], 'French 0');
  assert.equal(target._VSCODE_NLS_LANGUAGE, 'fr');
});

test('concurrent and later calls share the first promise and cannot change its requested or applied language', async () => {
  const gate = deferred();
  const calls = [];
  const target = {};
  const initializer = createEditorLocaleInitializer({ target, loaders: {
    en: async () => { calls.push('en'); return messages(); },
    de: () => { calls.push('de'); return gate.promise; },
    ja: () => { calls.push('ja'); return messages('Japanese'); },
  } });
  const first = initializer.initialize('de-DE');
  const concurrent = initializer.initialize('ja-JP');
  assert.equal(first, concurrent);
  await Promise.resolve();
  assert.deepEqual(calls, ['en', 'de']);
  gate.resolve(messages('German'));
  const ready = await first;
  const applied = target._VSCODE_NLS_MESSAGES;
  assert.equal(initializer.initialize('en'), first);
  assert.equal(await concurrent, ready);
  assert.equal(ready.requestedLocale, 'de');
  assert.equal(ready.appliedLocale, 'de');
  assert.equal(target._VSCODE_NLS_MESSAGES, applied);
  assert.equal(target._VSCODE_NLS_LANGUAGE, 'de');
  assert.deepEqual(calls, ['en', 'de']);
});

test('a rejected selected-language load falls back to immutable English and reports the real failure', async () => {
  const gate = deferred();
  const target = {};
  const initializer = createEditorLocaleInitializer({ target, loaders: {
    en: async () => messages(), ja: () => gate.promise,
  } });
  const pending = initializer.initialize('ja-JP');
  await Promise.resolve();
  assert.equal(initializer.getState().initialized, false);
  assert.equal(Object.hasOwn(target, '_VSCODE_NLS_MESSAGES'), false);
  gate.reject(new Error('resource download failed'));
  assert.deepEqual(await pending, { initialized: true, requestedLocale: 'ja', appliedLocale: 'en', loadFailed: true });
  assert.equal(target._VSCODE_NLS_LANGUAGE, 'en');
  assert.equal(target._VSCODE_NLS_MESSAGES[0], 'English 0');
  assert.equal(Object.isFrozen(target._VSCODE_NLS_MESSAGES), true);
});

test('incompatible or malformed selected bundles use English and a failed-load state', async () => {
  const malformed = messages('French');
  malformed[100] = 8;
  for (const selected of [messages().slice(1), malformed]) {
    const target = {};
    const initializer = createEditorLocaleInitializer({ target, loaders: {
      en: async () => messages(), fr: async () => selected,
    } });
    const ready = await initializer.initialize('fr');
    assert.equal(ready.initialized, true);
    assert.equal(ready.appliedLocale, 'en');
    assert.equal(ready.loadFailed, true);
    assert.equal(target._VSCODE_NLS_MESSAGES[100], 'English 100');
  }
});

test('selected null messages are filled from English without treating the selected language as failed', async () => {
  const selected = messages('German');
  selected[0] = null;
  selected[2032] = null;
  const target = {};
  const initializer = createEditorLocaleInitializer({ target, loaders: {
    en: async () => messages(), de: async () => selected,
  } });
  assert.deepEqual(await initializer.initialize('de'), { initialized: true, requestedLocale: 'de', appliedLocale: 'de', loadFailed: false });
  assert.equal(target._VSCODE_NLS_MESSAGES[0], 'English 0');
  assert.equal(target._VSCODE_NLS_MESSAGES[1], 'German 1');
  assert.equal(target._VSCODE_NLS_MESSAGES[2032], 'English 2032');
  assert.equal(selected[0], null);
});

test('Swedish without a loader uses English without claiming a resource-loading failure', async () => {
  const target = {};
  let calls = 0;
  const initializer = createEditorLocaleInitializer({ target, loaders: { en: async () => { calls += 1; return messages(); } } });
  assert.deepEqual(await initializer.initialize('sv-SE'), { initialized: true, requestedLocale: 'sv', appliedLocale: 'en', loadFailed: false });
  assert.equal(target._VSCODE_NLS_LANGUAGE, 'en');
  assert.equal(calls, 1);
});

test('regional Swedish with its project resource publishes Swedish before editor startup', async () => {
  const target = {};
  const calls = [];
  const initializer = createEditorLocaleInitializer({ target, loaders: {
    en: async () => { calls.push('en'); return messages(); },
    sv: async () => { calls.push('sv'); return messages('Svenska'); },
  } });
  assert.deepEqual(await initializer.initialize('sv-SE'),
    { initialized: true, requestedLocale: 'sv', appliedLocale: 'sv', loadFailed: false });
  assert.deepEqual(calls, ['en', 'sv']);
  assert.equal(target._VSCODE_NLS_LANGUAGE, 'sv');
  assert.equal(target._VSCODE_NLS_MESSAGES[0], 'Svenska 0');
});

test('regional Chinese and Brazilian Portuguese choices publish Monaco platform tags', async () => {
  for (const [requested, locale, tag] of [
    ['zh_CN', 'zh-Hans', 'zh-cn'], ['ZH-Hans-SG', 'zh-Hans', 'zh-cn'],
    ['pt_BR', 'pt-BR', 'pt-br'], ['pt', 'pt-BR', 'pt-br'],
  ]) {
    const target = {};
    const initializer = createEditorLocaleInitializer({ target, loaders: {
      en: async () => messages(), [locale]: async () => messages(locale),
    } });
    const ready = await initializer.initialize(requested);
    assert.equal(ready.requestedLocale, locale);
    assert.equal(ready.appliedLocale, locale);
    assert.equal(target._VSCODE_NLS_LANGUAGE, tag);
  }
});

test('English, unsupported and non-string requests initialize English once without loading another bundle', async () => {
  for (const requested of ['en-GB', 'unsupported', undefined, 12]) {
    const target = {};
    let englishCalls = 0;
    const initializer = createEditorLocaleInitializer({ target, loaders: {
      en: async () => { englishCalls += 1; return messages(); },
      fr: () => assert.fail('unrequested language'),
    } });
    assert.deepEqual(await initializer.initialize(requested), { initialized: true, requestedLocale: 'en', appliedLocale: 'en', loadFailed: false });
    assert.equal(englishCalls, 1);
    assert.equal(target._VSCODE_NLS_LANGUAGE, 'en');
  }
});

test('failed or invalid English prevents selected loading and publication and retains the same rejected promise', async () => {
  const invalid = messages();
  invalid[44] = null;
  for (const englishLoad of [
    async () => { throw new Error('English unavailable'); },
    async () => messages().slice(1), async () => invalid,
  ]) {
    const original = Object.freeze(['existing']);
    const target = { _VSCODE_NLS_MESSAGES: original, _VSCODE_NLS_LANGUAGE: 'existing' };
    let englishCalls = 0, selectedCalls = 0;
    const initializer = createEditorLocaleInitializer({ target, loaders: {
      en: () => { englishCalls += 1; return englishLoad(); },
      fr: () => { selectedCalls += 1; return messages('French'); },
    } });
    const before = initializer.getState();
    const pending = initializer.initialize('fr');
    await assert.rejects(pending);
    assert.equal(initializer.getState(), before);
    assert.equal(initializer.getState().initialized, false);
    assert.equal(target._VSCODE_NLS_MESSAGES, original);
    assert.equal(target._VSCODE_NLS_LANGUAGE, 'existing');
    assert.equal(initializer.initialize('en'), pending);
    assert.equal(englishCalls, 1);
    assert.equal(selectedCalls, 0);
  }
});

test('an injected target never replaces the process global editor messages', async () => {
  const beforeMessages = globalThis._VSCODE_NLS_MESSAGES;
  const beforeLanguage = globalThis._VSCODE_NLS_LANGUAGE;
  const target = {};
  const initializer = createEditorLocaleInitializer({ target, loaders: { en: async () => messages() } });
  await initializer.initialize('en');
  assert.equal(globalThis._VSCODE_NLS_MESSAGES, beforeMessages);
  assert.equal(globalThis._VSCODE_NLS_LANGUAGE, beforeLanguage);
  assert.notEqual(target._VSCODE_NLS_MESSAGES, beforeMessages);
});

test('application language-store changes do not reload or replace the initialized editor language', async () => {
  const writes = [];
  let systemLanguages = ['de-DE'];
  const store = createLocaleStore({ languages: () => systemLanguages,
    storage: { getItem: () => null, setItem: (key, value) => writes.push([key, value]) } });
  const target = {};
  const calls = [];
  const initializer = createEditorLocaleInitializer({ target, loaders: {
    en: async () => { calls.push('en'); return messages(); },
    de: async () => { calls.push('de'); return messages('German'); },
    fr: () => assert.fail('an application language change must not reload editor messages'),
    ja: () => assert.fail('a system language change must not reload editor messages'),
  } });
  const first = initializer.initialize(store.getLocale());
  const ready = await first;
  const applied = target._VSCODE_NLS_MESSAGES;
  store.setLocale('fr');
  assert.equal(store.getLocale(), 'fr');
  assert.equal(initializer.initialize(store.getLocale()), first);
  systemLanguages = ['ja-JP'];
  store.setLocale('system');
  store.refreshSystemLocale();
  assert.equal(store.getLocale(), 'ja');
  assert.equal(initializer.initialize(store.getLocale()), first);
  assert.equal(initializer.getState(), ready);
  assert.equal(target._VSCODE_NLS_MESSAGES, applied);
  assert.equal(target._VSCODE_NLS_LANGUAGE, 'de');
  assert.deepEqual(calls, ['en', 'de']);
  assert.equal(writes.length, 2);
});
