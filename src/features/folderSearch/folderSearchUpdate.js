const count = value => Number.isSafeInteger(value) && value >= 0;
const string = value => typeof value === 'string';
const failure = value => value === null || !!value && string(value.code) && string(value.detail);

// The native session sends cumulative pages. Late progress must never remove accepted rows.
export function acceptFolderSearchUpdate(value, lease, previous) {
  if (!value || value.searchId !== lease.searchId || value.workspaceId !== lease.root.id
    || !count(value.scannedFiles) || typeof value.finished !== 'boolean') return null;
  const result = value.result;
  if (!result || result.query !== lease.request.query || result.mode !== lease.request.mode
    || result.matchCase !== lease.request.matchCase || !count(result.totalMatches) || !count(result.fileCount)
    || !count(result.skippedFileCount) || !Array.isArray(result.skippedFiles) || typeof result.isTruncated !== 'boolean'
    || typeof result.elapsedSeconds !== 'number' || !Number.isFinite(result.elapsedSeconds) || result.elapsedSeconds < 0
    || !failure(result.error) || !Array.isArray(value.fileGroups)) return null;
  const ids = new Set(), groupIds = new Set();
  let matches = 0;
  for (const group of value.fileGroups) {
    if (!group || !string(group.id) || groupIds.has(group.id) || !string(group.fileName)
      || !string(group.path) || !string(group.relativePath) || !Array.isArray(group.matches)) return null;
    groupIds.add(group.id);
    for (const match of group.matches) {
      if (!match || !string(match.id) || ids.has(match.id) || !count(match.lineNumber) || match.lineNumber < 1
        || !string(match.lineText) || !count(match.matchCount) || match.matchCount < 1
        || !count(match.startColumn) || !count(match.endColumn) || match.endColumn < match.startColumn) return null;
      ids.add(match.id); matches += match.matchCount;
    }
  }
  if (matches !== result.totalMatches || value.fileGroups.length !== result.fileCount
    || result.skippedFiles.length > result.skippedFileCount) return null;
  for (const file of result.skippedFiles) {
    if (!file || !string(file.id) || !string(file.fileName) || !string(file.path) || !count(file.sizeBytes)
      || !count(file.limitBytes) || !failure(file.error)) return null;
  }
  if (previous && (previous.finished && !value.finished || previous.scannedFiles > value.scannedFiles
    || previous.result.totalMatches > result.totalMatches || previous.result.skippedFileCount > result.skippedFileCount
    || previous.result.elapsedSeconds > result.elapsedSeconds
    || previous.fileGroups.some(group => group.matches.some(match => !ids.has(match.id))))) return null;
  return Object.freeze({ ...value,
    result: Object.freeze({ ...result, skippedFiles: Object.freeze(result.skippedFiles.map(file => Object.freeze({ ...file }))) }),
    fileGroups: Object.freeze(value.fileGroups.map(group => Object.freeze({ ...group,
      matches: Object.freeze(group.matches.map(match => Object.freeze({ ...match }))),
    }))),
  });
}
