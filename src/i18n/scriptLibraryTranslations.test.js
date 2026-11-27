import test from 'node:test';
import assert from 'node:assert/strict';
import { LOCALE_RESOURCES } from './resources.js';
import { tForLocale } from './zh-Hans.js';

const codes = ['scriptLibraryRead', 'scriptLibraryWrite', 'scriptLibraryChanged', 'scriptLibraryUnavailable',
  'scriptLibraryTooLarge', 'scriptLibrarySelectionRead', 'scriptLibrarySelectionWrite', 'scriptLibraryInvalid',
  'scriptLibraryInvalidData', 'scriptLibraryReadOnly', 'scriptLibraryConflict', 'scriptLibraryLoading',
  'scriptLibraryNameRequired', 'scriptDisabled'];

test('all script-library storage failures and states have complete translations without unresolved parameters', () => {
  const keys = codes.map(code => `app.error.${code}`).concat([
    'app.script_library_loading', 'app.script_library_saving', 'app.script_library_unsaved',
    'app.script_library_save_failed', 'app.script_library_readonly', 'app.script_library_retry',
    'app.script_library_retry_selection', 'app.script_pinning_pending']);
  for (const [locale, strings] of Object.entries(LOCALE_RESOURCES)) {
    for (const key of keys) {
      assert.ok(strings[key]?.trim(), `${locale}: ${key}`);
      assert.doesNotMatch(tForLocale(locale, key), /\{\w+\}/, `${locale}: ${key}`);
      if (locale !== 'zh-Hans') assert.notEqual(strings[key], LOCALE_RESOURCES['zh-Hans'][key], `${locale}: fallback`);
    }
  }
});

test('main script-copy labels preserve a user-provided name in every language', () => {
  const name = '个人脚本 "test" 🙂';
  for (const locale of Object.keys(LOCALE_RESOURCES)) {
    for (const key of ['app.placeholder_disabled', 'app.placeholder_copy', 'app.user_saved_script_placeholder']) {
      const message = tForLocale(locale, key, { name });
      assert.ok(message.includes(name), `${locale}: ${key}`);
      assert.doesNotMatch(message, /\{\w+\}/);
    }
  }
});
