// main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0 collapseAllChildren:
// Collapse the selected directory and its registered descendants. Keep cached
// pages and pending reads so reopening does not discard already loaded rows.
export function applyWorkspaceCollapseTree(store, root, nodeId) {
  if (!store.isCurrent(root) || nodeId === root.rootId || !store.getNode(nodeId)?.isDirectory) return null;
  const directoryIds = new Set([nodeId]);
  for (const [id, node] of store.nodes) {
    if (!node.isDirectory || id === nodeId) continue;
    const visited = new Set();
    for (let parent = store.parents.get(id); parent && !visited.has(parent); parent = store.parents.get(parent)) {
      if (parent === nodeId) { directoryIds.add(id); break; }
      visited.add(parent);
    }
  }
  store.expanded = new Set([...store.expanded].filter(id => !directoryIds.has(id)));
  store.publish();
  return [...directoryIds];
}
