import test from 'node:test';
import assert from 'node:assert/strict';
import { SUPPORTED_LOCALES, getLocalePreference, setLocale } from './localeStore.js';
import { tForLocale } from './translate.js';
import { folderSearchErrorForLocale } from './folderSearchError.js';
import { folderReplaceError, folderReplaceErrorForLocale } from './folderReplaceError.js';

test('replacement preview native errors use the exact translated explanation in all eleven languages', () => {
  const codes = {
    workspaceReplaceUnavailable: 'app.workspace_replace_preview_unavailable',
    workspaceReplaceMultiKeyword: 'app.search_multi_keyword_replace_disabled',
    workspaceReplaceOutputTooLarge: 'app.workspace_replace_preview_output_too_large',
  };
  for (const { id } of SUPPORTED_LOCALES) {
    for (const [code, key] of Object.entries(codes)) {
      const message = folderReplaceErrorForLocale(id, { code, detail: 'generated untranslated backend status' });
      assert.equal(message, tForLocale(id, key), `${id}: ${code}`);
      assert.doesNotMatch(message, /generated untranslated backend status|\{\w+\}/);
    }
    assert.match(folderReplaceErrorForLocale(id, { code: 'workspaceReplaceOutputTooLarge' }), /64 MiB/);
  }
});

test('source-size skips and shared folder search failures keep their existing locale and detail behavior', () => {
  const errors = [
    { code: 'tooLarge', detail: 'generated source size' },
    { code: 'workspaceSearchRegex', detail: 'generated "$& 中文🙂" regex' },
    { code: 'workspaceSearchGlob' }, { code: 'workspaceSearchCancelled' },
    { code: 'workspaceSearchQuery', detail: 'empty query' },
    { code: 'workspaceSearchUnavailable' },
    { code: 'readOnly', detail: 'generated native cause' },
    { code: 'unexpected', detail: 'generated diagnostic' },
  ];
  for (const { id } of SUPPORTED_LOCALES) {
    for (const error of errors) {
      assert.equal(folderReplaceErrorForLocale(id, error), folderSearchErrorForLocale(id, error), `${id}: ${error.code}`);
    }
    assert.doesNotMatch(folderReplaceErrorForLocale(id, { code: 'tooLarge' }), /64 MiB/);
  }
});

test('the default helper follows current language while explicit locale never mutates it', () => {
  const previous = getLocalePreference();
  try {
    setLocale('ja');
    const error = { code: 'workspaceReplaceUnavailable' };
    assert.equal(folderReplaceError(error), tForLocale('ja', 'app.workspace_replace_preview_unavailable'));
    assert.equal(folderReplaceErrorForLocale('de-DE', error), tForLocale('de', 'app.workspace_replace_preview_unavailable'));
    assert.equal(folderReplaceErrorForLocale('not-a-locale', error), tForLocale('en', 'app.workspace_replace_preview_unavailable'));
    assert.equal(getLocalePreference(), 'ja');
  } finally { setLocale(previous); }
});

test('freshness failures preserve the exact relative filename once in every locale', () => {
  const name = 'generated/  "$& 中文🙂 {literal}.txt  ';
  for (const { id } of SUPPORTED_LOCALES) {
    const error = { code: 'workspaceReplaceChanged', detail: name };
    const message = folderReplaceErrorForLocale(id, error);
    assert.equal(message, tForLocale(id, 'app.workspace_replace_preview_changed', { name }), id);
    assert.equal(message.split(name).length, 2, id);
    assert.doesNotMatch(message, /workspaceReplaceChanged|\{name\}/);
  }
});

test('a freshness failure without a usable filename remains a localized unavailable preview', () => {
  for (const { id } of SUPPORTED_LOCALES) {
    for (const detail of [undefined, null, '', 17, { name: 'unexpected object' }]) {
      assert.equal(folderReplaceErrorForLocale(id, { code: 'workspaceReplaceChanged', detail }),
        tForLocale(id, 'app.workspace_replace_preview_unavailable'), id);
    }
  }
});

test('freshness errors follow the selected locale and explicit aliases keep application language unchanged', () => {
  const previous = getLocalePreference();
  try {
    setLocale('ko');
    const error = { code: 'workspaceReplaceChanged', detail: 'generated/changed.txt' };
    assert.equal(folderReplaceError(error), tForLocale('ko', 'app.workspace_replace_preview_changed', { name: error.detail }));
    assert.equal(folderReplaceErrorForLocale('ja-JP', error), tForLocale('ja', 'app.workspace_replace_preview_changed', { name: error.detail }));
    assert.equal(folderReplaceErrorForLocale('unknown', error), tForLocale('en', 'app.workspace_replace_preview_changed', { name: error.detail }));
    assert.equal(getLocalePreference(), 'ko');
  } finally { setLocale(previous); }
});

test('execution, history and restore failures use localized explanations without native status text', () => {
  const codes = {
    workspaceReplaceBackup: 'app.batch_history_load_failed',
    workspaceReplaceBackupCorrupt: 'app.batch_revert_missing_snapshot',
    workspaceReplaceRestoreUnavailable: 'app.batch_revert_missing_snapshot',
    workspaceReplaceHistoryRoot: 'app.batch_history_load_failed',
    workspaceReplaceInterrupted: 'app.batch_history_incomplete',
    workspaceReplaceUncertain: 'app.workspace_replace_execution_unavailable',
    workspaceReplaceBusy: 'app.workspace_replace_documents_busy',
    workspaceReplaceDirty: 'app.batch_revert_open_tab_has_unsaved_changes',
  };
  for (const { id } of SUPPORTED_LOCALES) for (const [code, key] of Object.entries(codes)) {
    assert.equal(folderReplaceErrorForLocale(id, { code, detail: 'generated native status' }), tForLocale(id, key));
  }
});
