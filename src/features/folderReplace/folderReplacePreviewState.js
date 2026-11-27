const count = value => Number.isSafeInteger(value) && value >= 0;
const string = value => typeof value === 'string';
const failure = value => value === null || !!value && string(value.code) && string(value.detail);

export function acceptReplacePreviewInfo(value, lease) {
  const search = lease.request.search;
  if (!value || value.workspaceId !== lease.root.id || !string(value.previewId) || !value.previewId
    || value.scope?.directoryId !== search.directoryId || !string(value.scope.name) || !string(value.scope.path)
    || value.query !== search.query || value.replacement !== lease.request.replacement
    || value.matchCase !== search.matchCase || value.wholeWord !== search.wholeWord
    || value.isRegex !== search.isRegex) return null;
  return Object.freeze({ ...value, scope: Object.freeze({ ...value.scope }) });
}

// Pages contain cumulative file summaries, never individual line-search rows.
// Preserve native full-text counts, including multiline and zero-width matches.
export function acceptReplacePreviewUpdate(value, lease, previous) {
  if (!value || value.workspaceId !== lease.root.id || value.previewId !== lease.previewId
    || !count(value.scannedFiles) || !count(value.totalMatches) || !count(value.fileCount)
    || !count(value.skippedFileCount) || !Array.isArray(value.files) || !Array.isArray(value.skippedFiles)
    || typeof value.finished !== 'boolean' || typeof value.cancelled !== 'boolean' || !failure(value.error)
    || value.cancelled && !value.finished) return null;
  const files = new Map();
  let matches = 0;
  for (const file of value.files) {
    if (!file || !string(file.id) || !file.id || files.has(file.id) || !string(file.fileName) || !string(file.path)
      || !string(file.relativePath) || !count(file.matchCount) || file.matchCount < 1
      || typeof file.changed !== 'boolean') return null;
    files.set(file.id, file); matches += file.matchCount;
  }
  if (!Number.isSafeInteger(matches) || matches !== value.totalMatches || files.size !== value.fileCount
    || value.skippedFiles.length > value.skippedFileCount) return null;
  const skippedIds = new Set();
  for (const file of value.skippedFiles) {
    if (!file || !string(file.id) || skippedIds.has(file.id) || !string(file.fileName) || !string(file.path)
      || !count(file.sizeBytes) || !count(file.limitBytes) || !failure(file.error)) return null;
    skippedIds.add(file.id);
  }
  if (previous && (previous.finished && !value.finished || previous.cancelled && !value.cancelled
    || previous.scannedFiles > value.scannedFiles || previous.totalMatches > value.totalMatches
    || previous.skippedFileCount > value.skippedFileCount || previous.files.some(file => {
      const next = files.get(file.id);
      return !next || ['fileName', 'path', 'relativePath', 'matchCount', 'changed'].some(key => file[key] !== next[key]);
    }) || previous.skippedFiles.some(file => !skippedIds.has(file.id)))) return null;
  return Object.freeze({ ...value, files: Object.freeze(value.files.map(file => Object.freeze({ ...file }))),
    skippedFiles: Object.freeze(value.skippedFiles.map(file => Object.freeze({ ...file }))),
    error: value.error ? Object.freeze({ ...value.error }) : null });
}

export function normalizePreviewPath(path) {
  const windows = /^(?:[a-z]:[\\/]|\\\\)/i.test(path);
  const source = windows ? path.replaceAll('\\', '/') : path;
  const parts = [];
  for (const part of source.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop(); else parts.push(part);
  }
  const normalized = `${source.startsWith('/') ? '/' : ''}${parts.join('/')}`;
  return windows ? normalized.toLowerCase() : normalized;
}

export function dirtyReplacePreviewDocuments(session, files) {
  const paths = new Set(files.map(file => normalizePreviewPath(file.path)));
  return (session.getSnapshot().documents ?? []).filter(document => document.dirty && document.path
    && paths.has(normalizePreviewPath(document.path)));
}

export function dirtyReplacePreviewError(documents) {
  return { localizationKey: 'app.workspace_replace_dirty_tabs_placeholder', params: {
    names: documents.slice(0, 3).map(document => document.name).join(', ') + (documents.length > 3 ? '…' : ''),
  } };
}
