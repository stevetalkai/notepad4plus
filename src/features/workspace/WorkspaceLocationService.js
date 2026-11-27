import { reconcileWorkspaceTree } from './workspaceTreeState.js';

// main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0:
// WorkspaceManager.loadAncestors and EditorViewModel+WorkspaceLocation.
export class WorkspaceLocationService {
  constructor(store) {
    this.store = store;
    this.generation = 0;
    this.token = 0;
    this.revealRequest = null;
  }

  reset() { this.generation += 1; this.revealRequest = null; }

  async reveal(documentId, { session, isCancelled = () => false } = {}) {
    const root = this.store.capture();
    if (!this.store.isCurrent(root)) throw { code: 'workspaceUnavailable' };
    const entry = session?.entries.get(documentId);
    if (!entry?.metadata.path) throw { code: 'fileRequired' };
    if (session.disposed || session.restoring) throw { code: 'documentBusy' };
    const target = { entry, buffer: entry.buffer, path: entry.metadata.path,
      version: entry.metadata.version, revision: entry.metadata.revision };
    const generation = ++this.generation;
    const current = () => this.store.isCurrent(root) && this.generation === generation && !isCancelled();
    const requireTarget = () => {
      if (session.disposed || session.entries.get(documentId) !== target.entry || entry.buffer !== target.buffer
        || entry.metadata.path !== target.path || entry.metadata.version !== target.version
        || entry.metadata.revision !== target.revision) throw { code: 'documentChanged' };
    };
    if (!this.store.platform.revealWorkspaceDocument) throw { code: 'desktopRequired' };
    let result;
    // If a user requests more rows while locating, repeat using that larger page
    // rather than letting the earlier reply shrink their current directory.
    while (current()) {
      requireTarget();
      const treeGeneration = this.store.treeGeneration;
      const counts = new Map(Object.entries(this.store.directories).map(([id, directory]) => [id, directory.requestedCount]));
      try {
        result = await this.store.platform.revealWorkspaceDocument({ workspaceId: root.id, documentId,
          requestedCounts: [...counts].map(([directoryId, visibleCount]) => ({ directoryId, visibleCount })) });
      } catch (error) { if (!current()) return null; requireTarget(); throw error; }
      if (!current()) return null;
      requireTarget();
      if (result.workspaceId !== root.id) throw { code: 'workspaceChanged' };
      const grew = Object.entries(this.store.directories).some(([id, directory]) => directory.requestedCount > (counts.get(id) ?? 0));
      if (treeGeneration !== this.store.treeGeneration || grew) continue;
      break;
    }
    if (!current()) return null;
    requireTarget();
    const directories = { ...this.store.directories };
    for (const directory of result.directories) {
      const id = directory.directoryId;
      directories[id] = { id, entries: directory.entries.map((node) => Object.freeze({ ...node })),
        requestedCount: Math.max(directories[id]?.requestedCount ?? 0, directory.visibleCount),
        visibleCount: directory.visibleCount, total: directory.total, hasMore: directory.hasMore,
        loaded: true, loading: false, error: null };
    }
    const expanded = new Set([...this.store.expanded, ...result.ancestorDirectoryIds]);
    const state = reconcileWorkspaceTree(root, directories, expanded);
    if (!state.nodes.get(result.nodeId) || state.nodes.get(result.nodeId).isDirectory) throw { code: 'workspaceNodeUnavailable' };
    Object.assign(this.store, state);
    for (const directory of result.directories) this.store.requests.delete(directory.directoryId);
    for (const id of this.store.requests.keys()) if (!state.nodes.get(id)?.isDirectory) this.store.requests.delete(id);
    this.revealRequest = { nodeId: result.nodeId, token: ++this.token, name: entry.metadata.name };
    this.store.publish();
    return this.revealRequest;
  }
}
