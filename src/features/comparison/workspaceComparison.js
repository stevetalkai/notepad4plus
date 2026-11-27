// main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0:
// EditorViewModel.compareFileAgainstBaseline reads both files from disk.
// These snapshots have no DocumentSession ownership or source model references.
export function captureWorkspaceComparison(result, root, baselineNodeId, nodeId) {
  if (result?.workspaceId !== root.id || result.baselineNodeId !== baselineNodeId || result.nodeId !== nodeId) {
    throw { code: 'workspaceChanged' };
  }
  const { left, right } = result;
  if (![left, right].every((source) => source && typeof source.text === 'string'
    && typeof source.name === 'string' && typeof source.path === 'string')) {
    throw { code: 'comparisonUnavailable' };
  }
  return Object.freeze({ kind: 'workspace', workspaceId: root.id, workspaceGeneration: root.generation,
    baselineNodeId, nodeId, originalId: null, modifiedId: null,
    originalName: left.name, modifiedName: right.name, originalPath: left.path, modifiedPath: right.path,
    originalText: left.text, modifiedText: right.text });
}
