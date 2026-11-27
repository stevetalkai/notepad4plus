const count = value => Number.isSafeInteger(value) && value >= 0;
const failure = value => value === null || !!value && typeof value.code === 'string' && typeof value.detail === 'string';
const unavailable = () => ({ localizationKey: 'app.workspace_replace_execution_unavailable' });
export { unavailable as folderReplaceExecutionUnavailable };

export function acceptFolderReplaceExecution(value, lease) {
  const update = lease.update;
  if (!value || value.workspaceId !== lease.root.id || value.previewId !== lease.previewId
    || value.plannedFiles !== update.fileCount || value.totalMatches !== update.totalMatches
    || !count(value.writtenMatches) || typeof value.cancelled !== 'boolean' || typeof value.historySaved !== 'boolean'
    || !(value.runId === null || typeof value.runId === 'string' && value.runId.length > 0)
    || !failure(value.error) || !Array.isArray(value.writtenFiles) || !Array.isArray(value.failedFiles)
    || !Array.isArray(value.refreshDirectoryIds) || value.refreshDirectoryIds.some(id => typeof id !== 'string' || !id)) return null;
  const planned = new Map(update.files.map(file => [file.id, file])), used = new Set(), documentIds = new Set();
  let matches = 0;
  for (const file of value.writtenFiles) {
    const original = planned.get(file?.id);
    if (!original || used.has(file.id) || file.relativePath !== original.relativePath || file.matchCount !== original.matchCount
      || !Array.isArray(file.documentIds) || new Set(file.documentIds).size !== file.documentIds.length
      || file.documentIds.some(id => typeof id !== 'string' || !id || documentIds.has(id))) return null;
    file.documentIds.forEach(id => documentIds.add(id)); used.add(file.id); matches += file.matchCount;
  }
  for (const file of value.failedFiles) {
    const original = planned.get(file?.id);
    if (!original || used.has(file.id) || file.relativePath !== original.relativePath
      || typeof file.uncertain !== 'boolean' || !file.error || !failure(file.error)) return null;
    used.add(file.id);
  }
  if (matches !== value.writtenMatches || !Number.isSafeInteger(matches) || used.size > 0 && value.runId === null
    || !value.error && !value.cancelled && (value.failedFiles.length || value.writtenFiles.length !== value.plannedFiles)) return null;
  return Object.freeze({ ...value,
    writtenFiles: Object.freeze(value.writtenFiles.map(file => Object.freeze({ ...file, documentIds: Object.freeze([...file.documentIds]) }))),
    failedFiles: Object.freeze(value.failedFiles.map(file => Object.freeze({ ...file, error: Object.freeze({ ...file.error }) }))),
    refreshDirectoryIds: Object.freeze([...new Set(value.refreshDirectoryIds)]), error: value.error ? Object.freeze({ ...value.error }) : null });
}
