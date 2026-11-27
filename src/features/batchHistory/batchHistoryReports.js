import { normalizeScriptResult } from '../scripts/scriptResultOperations.js';
import { BATCH_STATUSES } from './batchStatuses.js';

export const INITIAL_HISTORY_REPORTS = Object.freeze({ reports: [], reportLoading: false, reportError: null,
  reportHasMore: false, expandedReportId: null });
const fail = () => { throw { code: 'workspaceReplaceBackupCorrupt' }; };
const id = value => typeof value === 'string' && !!value;

export function acceptHistoryReportPage(value, root, run, offset, existing) {
  if (!run.batchReportAvailable || !value || value.workspaceId !== root.id || value.runId !== run.id
    || value.offset !== offset || value.totalFiles !== run.batch.processedFiles || !Array.isArray(value.files)
    || value.files.length > 200 || typeof value.hasMore !== 'boolean' || offset + value.files.length > value.totalFiles
    || value.hasMore !== (offset + value.files.length < value.totalFiles)
    || !value.files.length && value.hasMore) return fail();
  const seen = new Set(existing.map(file => file.id)), backups = new Set(run.files.map(file => file.id));
  const files = value.files.map(file => {
    if (!id(file?.id) || seen.has(file.id) || typeof file.fileName !== 'string' || typeof file.relativePath !== 'string'
      || !BATCH_STATUSES.includes(file.status) || file.status === 'reverted'
      || !(file.backupFileId === null || id(file.backupFileId) && backups.has(file.backupFileId))
      || run.batch.isPreview && file.backupFileId !== null
      || !(file.error === null || id(file.error?.code) && typeof file.error.detail === 'string')) return fail();
    let result;
    try {
      // Reuse the native diagnostic/summary validator, without loading original
      // text, output text or logs into the historical report page.
      result = normalizeScriptResult({ status: 'success', mode: 'analyze', text: '', shouldApplyText: false,
        summary: file.summary, diagnostics: file.diagnostics, selection: null, logs: [], copyText: null });
    } catch { return fail(); }
    seen.add(file.id);
    return Object.freeze({ id: file.id, fileName: file.fileName, relativePath: file.relativePath, status: file.status,
      summary: result.summary, diagnostics: result.diagnostics, backupFileId: file.backupFileId,
      error: file.error ? Object.freeze({ code: file.error.code, detail: file.error.detail }) : null });
  });
  return Object.freeze({ files: Object.freeze(files), hasMore: value.hasMore });
}
