export const WORKSPACE_PAGE_SIZE = 200;

export function emptyDirectory(id) {
  return { id, entries: [], visibleCount: 0, requestedCount: WORKSPACE_PAGE_SIZE,
    total: 0, hasMore: false, loaded: false, loading: false, error: null };
}

// Node identities and path checks belong to the native directory session.
// Only nodes reachable through its returned tree are exposed to callers.
export function reconcileWorkspaceTree(root, directories, expanded) {
  const nodes = new Map(), parents = new Map(), reachable = new Set();
  if (root) {
    nodes.set(root.rootId, { id: root.rootId, name: root.name, path: root.path, isDirectory: true });
    const visit = (id) => {
      if (reachable.has(id)) return;
      reachable.add(id);
      for (const entry of directories[id]?.entries ?? []) {
        if (nodes.has(entry.id)) continue;
        nodes.set(entry.id, entry);
        parents.set(entry.id, id);
        if (entry.isDirectory) visit(entry.id);
      }
    };
    visit(root.rootId);
  }
  return { nodes, parents,
    directories: Object.fromEntries(Object.entries(directories).filter(([id]) => reachable.has(id))),
    expanded: new Set([...expanded].filter((id) => reachable.has(id))) };
}

export function refreshDirectoryIds(root, parents, expanded, directories = {}) {
  const ids = new Set(root ? [root.rootId] : []);
  const loaded = Object.values(directories).filter((directory) => directory.loaded).map((directory) => directory.id);
  for (const id of [...expanded, ...loaded]) {
    let current = id;
    while (current && !ids.has(current)) {
      ids.add(current);
      current = parents.get(current);
    }
  }
  return ids;
}
