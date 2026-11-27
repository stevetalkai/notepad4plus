const count = value => Number.isSafeInteger(value) && value >= 0;
const text = value => typeof value === 'string' && value.length > 0;
const summaryKeys = ['totalFiles', 'transformedCount', 'analyzedCount', 'noChangeCount', 'errorCount', 'skippedCount'];

// Older replacement records did not expose an operation kind. Their meaning
// remains unchanged; script records must carry their actual script metadata.
export function acceptBatchHistoryMetadata(run) {
  if (!run || typeof run !== 'object') return null;
  const operationKind = run.operationKind ?? 'workspaceReplace';
  const batchReportAvailable = run.batchReportAvailable ?? false;
  if (typeof batchReportAvailable !== 'boolean') return null;
  if (operationKind === 'workspaceReplace') {
    return run.batch == null && !batchReportAvailable ? Object.freeze({ operationKind, batch: null, batchReportAvailable: false }) : null;
  }
  if (operationKind !== 'batchScript' || !text(run.batch?.scriptId) || !text(run.batch?.scriptName)) return null;
  const summary = run.batch.summary;
  if (!summary || summaryKeys.some(key => !count(summary[key]))
    || !Number.isFinite(summary.elapsedSeconds) || summary.elapsedSeconds < 0
    || summary.totalFiles < run.plannedFileCount
    || summaryKeys.slice(1).reduce((sum, key) => sum + summary[key], 0) > summary.totalFiles) return null;
  const processedFiles = summaryKeys.slice(1).reduce((sum, key) => sum + summary[key], 0);
  const mode = run.batch.mode ?? null;
  const isPreview = run.batch.isPreview ?? false;
  const linesAdded = run.batch.linesAdded ?? 0, linesDeleted = run.batch.linesDeleted ?? 0;
  const errorDetails = run.batch.errorDetails ?? [];
  if (mode !== null && !['preview', 'execution', 'apply'].includes(mode) || typeof isPreview !== 'boolean'
    || mode !== null && isPreview !== (mode === 'preview') || !count(linesAdded) || !count(linesDeleted)
    || run.batch.processedFiles !== undefined && run.batch.processedFiles !== processedFiles
    || batchReportAvailable && (mode === null || run.batch.isPreview === undefined || run.batch.processedFiles === undefined)
    || !Array.isArray(errorDetails) || errorDetails.length > 3
    || errorDetails.some(item => typeof item?.relativePath !== 'string' || !text(item.error?.code)
      || typeof item.error.detail !== 'string')) return null;
  return Object.freeze({ operationKind, batchReportAvailable, batch: Object.freeze({ scriptId: run.batch.scriptId,
    scriptName: run.batch.scriptName,
    mode, isPreview, processedFiles, linesAdded, linesDeleted,
    errorDetails: Object.freeze(errorDetails.map(item => Object.freeze({ relativePath: item.relativePath,
      error: Object.freeze({ code: item.error.code, detail: item.error.detail }) }))),
    summary: Object.freeze(Object.fromEntries([...summaryKeys, 'elapsedSeconds'].map(key => [key, summary[key]]))) }) });
}
