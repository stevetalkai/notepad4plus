import test from 'node:test';
import assert from 'node:assert/strict';
import { folderSearchError, folderSearchErrorForLocale } from './folderSearchError.js';
import { SUPPORTED_LOCALES, getLocalePreference, setLocale, subscribeLocale } from './localeStore.js';
import { errorMessage, tForLocale } from './translate.js';

test('folder regex errors keep the exact native detail once in each selected language', () => {
  const detail = 'U_REGEX_RULE_SYNTAX "$& 中文🙂"';
  for (const { id } of SUPPORTED_LOCALES) {
    const message = folderSearchErrorForLocale(id, { code: 'workspaceSearchRegex', detail });
    assert.equal(message, tForLocale(id, 'app.workspace_regex_invalid_placeholder', { detail }), id);
    assert.equal(message.split(detail).length, 2, id);
    assert.doesNotMatch(message, /\{detail\}/, id);
    const missing = folderSearchErrorForLocale(id, { code: 'workspaceSearchRegex' });
    assert.ok(missing.includes(tForLocale(id, 'app.unknown_search_error')), id);
    assert.doesNotMatch(missing, /undefined|null/, id);
  }
});

test('glob, cancellation, running and unavailable native statuses use localized existing source text', () => {
  const mapping = {
    workspaceSearchGlob: 'app.batch_glob_invalid_pattern',
    workspaceSearchCancelled: 'app.folder_search_cancelled',
    workspaceSearchBusy: 'app.workspace_searching',
    tooLarge: 'app.folder_search_size_limit',
    workspaceSearchUnavailable: 'app.unknown_search_error',
    workspaceSearchUnicode: 'app.unknown_search_error',
  };
  for (const { id } of SUPPORTED_LOCALES) {
    for (const [code, key] of Object.entries(mapping)) {
      const message = folderSearchErrorForLocale(id, { code, detail: 'generated English backend status' });
      assert.equal(message, tForLocale(id, key), `${id}: ${code}`);
      assert.doesNotMatch(message, /generated English backend status|\{\w+\}/, `${id}: ${code}`);
    }
  }
});

test('empty native query validation shows the search prompt without leaking the backend sentence', () => {
  for (const { id } of SUPPORTED_LOCALES) {
    for (const detail of [undefined, 'empty query', 'unrecognized input']) {
      assert.equal(folderSearchErrorForLocale(id, { code: 'workspaceSearchQuery', detail }),
        tForLocale(id, 'app.please_enter_search_text'), id);
    }
  }
});

test('an explicit keyword count chooses its correct bound while a range-only message reports both bounds', () => {
  for (const { id } of SUPPORTED_LOCALES) {
    assert.equal(folderSearchErrorForLocale(id, { code: 'workspaceSearchQuery', detail: 'multi-keyword count=1' }),
      tForLocale(id, 'app.search_multi_keyword_too_few_placeholder', { count: 2 }), id);
    assert.equal(folderSearchErrorForLocale(id, { code: 'workspaceSearchQuery', detail: 'keywords count: 9' }),
      tForLocale(id, 'app.search_multi_keyword_too_many_placeholder', { count: 8 }), id);
    const low = tForLocale(id, 'app.search_multi_keyword_too_few_placeholder', { count: 2 });
    const high = tForLocale(id, 'app.search_multi_keyword_too_many_placeholder', { count: 8 });
    const generic = folderSearchErrorForLocale(id, { code: 'workspaceSearchQuery',
      detail: 'multi-keyword search needs 2 to 8 keywords' });
    assert.equal(generic, `${low}\n${high}`, id);
    assert.doesNotMatch(generic, /multi-keyword search needs|\{\w+\}/, id);
    assert.equal(folderSearchErrorForLocale(id, { code: 'workspaceSearchQuery', detail: 'keyword count: 5' }),
      tForLocale(id, 'app.please_enter_search_text'), id);
  }
});

test('explicit-locale fallbacks keep known native messages and details without changing the application language', () => {
  const previous = getLocalePreference();
  const detail = 'generated-path: access denied "$&"';
  let languageNotifications = 0;
  try {
    setLocale('en');
    const stop = subscribeLocale(() => languageNotifications++);
    try {
      for (const { id } of SUPPORTED_LOCALES) {
        for (const code of ['workspaceChanged', 'workspaceLink', 'desktopRequired', 'encoding', 'tabLimit']) {
          assert.equal(folderSearchErrorForLocale(id, { code, detail }),
            `${tForLocale(id, `app.error.${code}`)}\n${detail}`, `${id}: ${code}`);
        }
        assert.equal(folderSearchErrorForLocale(id, { code: 'futureCode', detail }),
          tForLocale(id, 'app.error.generic', { detail }), id);
        assert.equal(folderSearchErrorForLocale(id, new Error(detail)),
          tForLocale(id, 'app.error.generic', { detail }), id);
      }
      assert.equal(getLocalePreference(), 'en');
      assert.equal(languageNotifications, 0);
    } finally { stop(); }
  } finally { setLocale(previous); }
});

test('global folder-search errors follow current locale and retain the existing generic error entry point', () => {
  const previous = getLocalePreference();
  try {
    for (const { id } of SUPPORTED_LOCALES) {
      setLocale(id);
      assert.equal(folderSearchError({ code: 'workspaceSearchCancelled', detail: 'backend status' }),
        tForLocale(id, 'app.folder_search_cancelled'), id);
      for (const error of [{ code: 'readOnly', detail: 'generated details' },
        { code: 'unknown', detail: 'generated error' }, Error('generated message')]) {
        assert.equal(folderSearchError(error), errorMessage(error), id);
      }
    }
    assert.equal(folderSearchErrorForLocale('not-a-locale', { code: 'workspaceSearchGlob' }),
      tForLocale('en', 'app.batch_glob_invalid_pattern'));
    assert.equal(folderSearchErrorForLocale('sv-SE', { code: 'workspaceSearchBusy' }),
      tForLocale('sv', 'app.workspace_searching'));
  } finally { setLocale(previous); }
});
