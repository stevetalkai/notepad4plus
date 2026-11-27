export async function handleWorkspaceNodeUtilityAction({ id, options, workspaceFiles }) {
  if (!['workspace-show-node', 'workspace-copy-path', 'workspace-copy-name', 'workspace-collapse-directory'].includes(id)) return false;
  const controller = workspaceFiles.utilityController, target = { target: options.target };
  try {
    if (id === 'workspace-show-node') await controller.show(options.nodeId, target);
    else if (id === 'workspace-collapse-directory') {
      const result = await controller.collapse(options.nodeId, target);
      if (result && !result.stale) workspaceFiles.clearStatus();
    } else await controller.readText(options.nodeId, id === 'workspace-copy-path' ? 'path' : 'name', target);
  } catch (error) {
    workspaceFiles.failed(id === 'workspace-show-node' ? 'revealFailed' : id === 'workspace-collapse-directory'
      ? 'collapseFailed' : 'copyFailed', error, options.target?.root);
  }
  return true;
}
