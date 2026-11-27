import { captureRenameDocuments } from '../documents/workspaceRenameDocuments.js';

// main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0 renameWorkspaceFile:
// dirty/pinned documents keep their models and only receive the moved paths.
export class WorkspaceRenameOperations {
  constructor({ workspace, session, onEvent = () => {} }) {
    Object.assign(this, { workspace, session, onEvent });
    this.generation = 0;
    this.disposed = false;
  }

  cancel = () => { this.generation += 1; };
  dispose = () => { this.disposed = true; this.cancel(); };
  begin(nodeId) {
    return { root: this.workspace.capture(), node: this.workspace.getNode(nodeId),
      treeGeneration: this.workspace.treeGeneration };
  }

  async rename(nodeId, newName, { target = this.begin(nodeId), isCancelled = () => false } = {}) {
    const { workspace, session } = this, { root, node, treeGeneration } = target;
    if (this.disposed || !workspace.isCurrent(root)) throw { code: 'workspaceUnavailable' };
    if (!node || node.id !== nodeId || nodeId === root.rootId) throw { code: 'workspaceNodeUnavailable' };
    if (session.disposed || session.restoring) throw { code: 'documentBusy' };
    const generation = ++this.generation;
    const current = () => !this.disposed && generation === this.generation && workspace.isCurrent(root) && !isCancelled();
    const validTarget = () => {
      if (!current() || workspace.treeGeneration !== treeGeneration || workspace.getNode(nodeId) !== node) return false;
      for (let id = workspace.parents.get(nodeId); id; id = workspace.parents.get(id)) {
        if (!workspace.expanded.has(id)) return false;
      }
      return true;
    };
    newName = typeof newName === 'string' ? newName.trim() : '';
    if (!newName || newName === node.name || !validTarget()) return null;
    const result = await session.runFileRename(async () => {
      if (!validTarget()) return null;
      const captured = captureRenameDocuments(session);
      let value;
      try { value = await workspace.platform.renameWorkspaceNode({ workspaceId: root.id, nodeId, newName }); }
      catch (error) {
        if (!current()) return { kind: 'renamed', oldName: node.name, entry: null,
          errors: [error], refreshErrors: [], stale: true };
        throw error;
      }
      if (value?.workspaceId !== root.id || value.entry?.id !== nodeId
        || typeof value.entry.name !== 'string' || typeof value.entry.path !== 'string'
        || !Array.isArray(value.documents)) {
        if (!current()) return { kind: 'renamed', oldName: node.name, entry: null,
          errors: [{ code: 'workspaceChanged' }], refreshErrors: [], stale: true };
        throw { code: 'workspaceChanged' };
      }
      const result = { kind: 'renamed', workspaceId: root.id, parentId: value.parentId,
        oldName: node.name, newName: value.entry.name, entry: Object.freeze({ ...value.entry }),
        nodes: value.nodes, documents: value.documents, unchanged: value.unchanged,
        affectedDocumentIds: value.affectedDocumentIds ?? value.documents.map(document => document.id),
        confirmed: value.confirmed !== false, warning: value.warning ?? null,
        applied: [], errors: value.warning ? [value.warning] : [], refreshErrors: [], stale: !current() };
      if (result.confirmed) {
        const applied = session.applyWorkspaceRenameDocuments(value.documents, captured);
        result.applied = applied.applied;
        result.errors.push(...applied.errors);
        workspace.applyRename(root, value);
      }
      result.stale ||= !current();
      return result;
    }).catch(error => {
      if (current()) throw error;
      return { kind: 'renamed', oldName: node.name, entry: null, errors: [error], refreshErrors: [], stale: true };
    });
    if (!result || !workspace.isCurrent(root)) return result;
    const refreshed = await Promise.allSettled([Promise.resolve().then(() => workspace.isCurrent(root) ? workspace.refresh() : null),
      Promise.resolve().then(() => workspace.isCurrent(root) ? workspace.refreshIndex() : null)]);
    result.refreshErrors = refreshed.filter(value => value.status === 'rejected').map(value => value.reason);
    result.stale ||= !current();
    if (!result.stale && result.confirmed && !result.unchanged && !result.errors.length) this.onEvent(result);
    return result;
  }
}
