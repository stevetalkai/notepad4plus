const count = value => Number.isSafeInteger(value) && value >= 0;

// A complete scan is not a fresh confirmation until native verifies the
// exact retained file identities and original bytes, including unchanged files.
export function acceptFolderReplaceValidation(value, lease, update) {
  if (!update?.finished || update.cancelled || update.error || !value
    || value.workspaceId !== lease.root.id || value.previewId !== lease.previewId
    || update.workspaceId !== value.workspaceId || update.previewId !== value.previewId
    || !count(value.totalMatches) || value.totalMatches !== update.totalMatches
    || !count(value.fileCount) || value.fileCount !== update.fileCount
    || !count(value.verifiedFiles) || value.verifiedFiles !== update.fileCount) return null;
  return Object.freeze({ workspaceId: value.workspaceId, previewId: value.previewId,
    totalMatches: value.totalMatches, fileCount: value.fileCount, verifiedFiles: value.verifiedFiles });
}
