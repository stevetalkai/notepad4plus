import { getLocale, matchLocale } from './localeStore.js';
import { folderSearchErrorForLocale } from './folderSearchError.js';
import { tForLocale } from './translate.js';

const previewKeys = Object.freeze({
  workspaceReplaceUnavailable: 'app.workspace_replace_preview_unavailable',
  workspaceReplaceMultiKeyword: 'app.search_multi_keyword_replace_disabled',
  // Generated replacement output has its own 64 MiB limit. The original
  // 1,000,000-byte source-file limit remains a skipped-file search condition.
  workspaceReplaceOutputTooLarge: 'app.workspace_replace_preview_output_too_large',
  workspaceReplaceBackup: 'app.batch_history_load_failed',
  workspaceReplaceBackupCorrupt: 'app.batch_revert_missing_snapshot',
  workspaceReplaceRestoreUnavailable: 'app.batch_revert_missing_snapshot',
  workspaceReplaceHistoryRoot: 'app.batch_history_load_failed',
  workspaceReplaceInterrupted: 'app.batch_history_incomplete',
  workspaceReplaceUncertain: 'app.workspace_replace_execution_unavailable',
  workspaceReplaceBusy: 'app.workspace_replace_documents_busy',
  workspaceReplaceDirty: 'app.batch_revert_open_tab_has_unsaved_changes',
});

export function folderReplaceErrorForLocale(locale, error) {
  const language = matchLocale(locale) ?? 'en';
  if (error?.code === 'workspaceReplaceChanged') {
    return typeof error.detail === 'string' && error.detail.length > 0
      ? tForLocale(language, 'app.workspace_replace_preview_changed', { name: error.detail })
      : tForLocale(language, 'app.workspace_replace_preview_unavailable');
  }
  const key = previewKeys[error?.code];
  return key ? tForLocale(language, key) : folderSearchErrorForLocale(language, error);
}

export function folderReplaceError(error) {
  return folderReplaceErrorForLocale(getLocale(), error);
}
