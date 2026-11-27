import { graphemeSegments } from 'unicode-segmenter/grapheme';
import { acceptBatchHistoryMetadata } from './batchHistoryMetadata.js';

const integer = value => Number.isSafeInteger(value) && value >= 0;
const identifier = value => typeof value === 'string' && value.length > 0;
const timestamp = value => integer(value) && value <= 8_640_000_000_000_000;
const optionalTime = value => value === null || timestamp(value);
const states = new Set(['backedUp', 'writing', 'written', 'failed', 'uncertain',
  'restoring', 'restored', 'restoreFailed', 'restoreUncertain']);
const safeError = value => value === null ? null : identifier(value?.code) ? { code: value.code } : undefined;

export function acceptBatchHistory(value, root) {
  if (!root || value?.workspaceId !== root.id || !Array.isArray(value.runs) || !Array.isArray(value.warnings)
    || !integer(value.prunedRuns)) return null;
  const runIds = new Set(), runs = [];
  for (const run of value.runs) {
    const metadata = acceptBatchHistoryMetadata(run);
    if (!metadata) return null;
    if (!identifier(run.id) || runIds.has(run.id) || typeof run.query !== 'string'
      || !timestamp(run.createdAtMillis) || !optionalTime(run.expiresAtMillis)
      || metadata.operationKind === 'workspaceReplace' && run.expiresAtMillis === null
      || ![run.plannedFileCount, run.totalMatches, run.modifiedCount,
        run.restorableFiles].every(integer) || !optionalTime(run.finishedAtMillis)
      || typeof run.cancelled !== 'boolean' || typeof run.finished !== 'boolean' || typeof run.active !== 'boolean'
      || (run.expiresAtMillis !== null && run.expiresAtMillis < run.createdAtMillis)
      || (run.finishedAtMillis !== null && run.finishedAtMillis < run.createdAtMillis)
      || run.modifiedCount > run.plannedFileCount || run.restorableFiles > run.modifiedCount
      || !Array.isArray(run.files) || run.files.length > run.plannedFileCount || safeError(run.error) === undefined) return null;
    const ids = new Set(), files = [];
    for (const file of run.files) {
      if (!identifier(file.id) || ids.has(file.id) || typeof file.relativePath !== 'string'
        || !states.has(file.state) || !integer(file.matchCount) || !optionalTime(file.restoredAtMillis)
        || safeError(file.error) === undefined) return null;
      ids.add(file.id);
      files.push(Object.freeze({ id: file.id, relativePath: file.relativePath, state: file.state,
        matchCount: file.matchCount, restoredAtMillis: file.restoredAtMillis, error: safeError(file.error) }));
    }
    runIds.add(run.id);
    runs.push(Object.freeze({ ...metadata, id: run.id, query: run.query, createdAtMillis: run.createdAtMillis,
      finishedAtMillis: run.finishedAtMillis, expiresAtMillis: run.expiresAtMillis,
      plannedFileCount: run.plannedFileCount, totalMatches: run.totalMatches, modifiedCount: run.modifiedCount,
      restorableFiles: run.restorableFiles, cancelled: run.cancelled, finished: run.finished, active: run.active,
      error: safeError(run.error), files: Object.freeze(files) }));
  }
  const warnings = value.warnings.map(safeError);
  return warnings.some(warning => !warning) ? null : { runs: Object.freeze(runs), warnings: Object.freeze(warnings) };
}

export function acceptBatchHistoryPreview(value, root, run, file) {
  if (value?.workspaceId !== root.id || value.runId !== run.id || value.fileId !== file.id
    || !['name', 'relativePath', 'backupText', 'currentText'].every(key => typeof value[key] === 'string')) return null;
  return { name: value.name, relativePath: value.relativePath, backupText: value.backupText, currentText: value.currentText };
}

export function shortHistoryQuery(query) {
  const parts = [];
  for (const { segment } of graphemeSegments(query)) {
    if (parts.length === 24) return parts.join('') + '…';
    parts.push(segment);
  }
  return parts.join('');
}

export function historyErrors(run) {
  const batchErrors = (run.batch?.errorDetails ?? []).map(item => ({ ...item.error, name: item.relativePath }));
  const fileErrors = run.files.filter(file => file.error && !batchErrors.some(error =>
    error.name === file.relativePath && error.code === file.error.code))
    .map(file => ({ ...file.error, name: file.relativePath }));
  return [...(run.error ? [run.error] : []), ...batchErrors, ...fileErrors];
}

export function historyErrorCount(run) {
  return Math.max(historyErrors(run).length, run.batch?.summary.errorCount ?? 0);
}

export function restorableHistory(run, now = Date.now()) {
  return !!run && !run.batch?.isPreview && run.finished && !run.active && run.expiresAtMillis !== null
    && run.expiresAtMillis > now && run.restorableFiles > 0;
}
