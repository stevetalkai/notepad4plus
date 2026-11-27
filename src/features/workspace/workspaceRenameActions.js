// Rename failures use main's status message. The existing editor and comparison
// remain installed; a disk rename does not open or activate a document.
export async function handleWorkspaceRenameAction({ id, options, workspaceFiles }) {
  if (id !== 'workspace-rename') return false;
  try {
    const result = await workspaceFiles.renameController.rename(options.nodeId, options.newName, { target: options.target });
    if (result && !result.stale && (result.errors.length || result.refreshErrors.length)) {
      workspaceFiles.renameWarning(result);
    }
  } catch (error) { workspaceFiles.failed('renameFailed', error, options.target?.root); }
  return true;
}
