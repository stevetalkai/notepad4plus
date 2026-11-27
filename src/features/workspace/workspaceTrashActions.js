export async function handleWorkspaceTrashAction({ id, options, workspaceFiles, flushBeforeRelease }) {
  if (id !== 'workspace-trash') return false;
  try {
    const result = await workspaceFiles.trashController.trash(options.nodeId,
      { target: options.target, flushBeforeRelease });
    if (result && !result.stale && (result.errors.length || result.refreshErrors.length)) {
      workspaceFiles.trashWarning(result);
    }
  } catch (error) { workspaceFiles.failed('trashFailed', error, options.target?.root); }
  return true;
}
