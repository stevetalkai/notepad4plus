export function applyWorkspaceTrashTree(store, root, nodeId) {
  if (!store.isCurrent(root)) return false;
  store.treeGeneration += 1;
  store.requests.clear();
  store.refreshRequest = null;
  store.refreshing = false;
  store.directories = Object.fromEntries(Object.entries(store.directories).map(([id, directory]) => [id,
    { ...directory, loading: false, entries: directory.entries.filter(entry => entry.id !== nodeId) }]));
  store.reconcile();
  store.publish();
  return true;
}
