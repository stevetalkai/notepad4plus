import { t, errorMessage } from '../../i18n/zh-Hans.js';
import { getLocale } from '../../i18n/localeStore.js';
import { shortHistoryQuery } from './batchHistoryState.js';
import { folderReplaceError } from '../../i18n/folderReplaceError.js';

export const historyTitle = run => run.operationKind === 'batchScript' ? run.batch.scriptName
  : t('app.workspace_replace_history_name_placeholder', { query: shortHistoryQuery(run.query) });
export function historySummary(run) {
  if (run.operationKind !== 'batchScript') return t('app.batch_history_summary', {
    written: run.modifiedCount, planned: run.plannedFileCount, matches: run.totalMatches });
  const summary = run.batch.summary;
  const categories = [['transformedCount', 'app.batch_status_modified'], ['analyzedCount', 'app.batch_status_analyzed'],
    ['noChangeCount', 'app.unchanged'], ['errorCount', 'app.batch_status_errors'], ['skippedCount', 'app.batch_status_skipped']];
  return [t('app.batch_files_placeholder', { count: summary.totalFiles }),
    ...categories.filter(([key]) => summary[key] > 0).map(([key, label]) => `${t(label)} ${summary[key]}`)].join(' · ');
}
export const historyMode = run => !run.batch?.mode ? '' : t(run.batch.mode === 'preview' ? 'app.dry_run_badge'
  : run.batch.mode === 'apply' ? 'app.batch_apply' : 'app.batch_execute_action');
export const historyDate = run => new Intl.DateTimeFormat(getLocale(), { dateStyle: 'short', timeStyle: 'short' }).format(run.createdAtMillis);
export const historyDuration = run => run.finishedAtMillis === null ? '' : new Intl.NumberFormat(getLocale(), {
  style: 'unit', unit: 'second', unitDisplay: 'narrow', minimumFractionDigits: 1, maximumFractionDigits: 1,
}).format(run.operationKind === 'batchScript' ? run.batch.summary.elapsedSeconds : Math.max(0, run.finishedAtMillis - run.createdAtMillis) / 1000);
export function historyError(error) {
  if (error?.localizationKey) return t(error.localizationKey, error.params);
  if (error?.code === 'workspaceReplaceChanged' || error?.code === 'changedOnDisk') {
    return t('app.batch_revert_file_changed_after_run');
  }
  if (error?.code?.startsWith('workspaceReplace')) return folderReplaceError(error);
  if (error?.code?.startsWith('workspaceBatch') || error?.code?.startsWith('script')) return errorMessage({ code: error.code });
  return t('app.batch_history_load_failed');
}

export function historyReportError(error) {
  return typeof error?.detail === 'string' && error.detail.length > 0 ? errorMessage(error) : historyError(error);
}

export const historyReportRestored = (row, run) => row.backupFileId !== null && run.files.some(file =>
  file.id === row.backupFileId && (file.state === 'restored' || file.restoredAtMillis !== null));

export function historyFileName(relativePath, rootPath = '') {
  const windows = /^[A-Za-z]:[\\/]/u.test(rootPath) || rootPath.startsWith('\\\\');
  return relativePath.split(windows ? /[\\/]/u : '/').at(-1);
}
