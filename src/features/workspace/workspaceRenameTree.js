// Native opaque IDs survive a move, including registered descendants. Display
// paths are replaced from the response; they never determine node ownership.
export function applyWorkspaceRenameTree(store, root, result) {
  if (!store.isCurrent(root)) return false;
  const changed = new Map((result.nodes ?? [result.entry]).map(node => [node.id, node]));
  store.treeGeneration += 1;
  store.requests.clear();
  store.refreshRequest = null;
  store.refreshing = false;
  store.directories = Object.fromEntries(Object.entries(store.directories).map(([id, directory]) => [id,
    { ...directory, loading: false, entries: directory.entries.map(entry => changed.has(entry.id)
      ? Object.freeze({ ...changed.get(entry.id) }) : entry) }]));
  store.reconcile();
  store.publish();
  return true;
}
