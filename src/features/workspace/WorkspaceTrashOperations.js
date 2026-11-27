import { captureTrashDocuments, validateTrashPlan, assertTrashDocuments } from '../documents/workspaceTrashDocuments.js';
import { applyWorkspaceTrashTree } from './workspaceTrashTree.js';

// main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0 trashWorkspaceFile:
// dirty before pinned, close related clean tabs, then use the system trash.
export class WorkspaceTrashOperations {
  constructor({ workspace, session, onEvent = () => {} }) {
    Object.assign(this, { workspace, session, onEvent });
    this.generation = 0;
    this.disposed = false;
  }

  cancel = () => { this.generation += 1; };
  dispose = () => { this.disposed = true; this.cancel(); };
  begin(nodeId) {
    return { root: this.workspace.capture(), node: this.workspace.getNode(nodeId), treeGeneration: this.workspace.treeGeneration };
  }

  async trash(nodeId, { target = this.begin(nodeId), isCancelled = () => false, flushBeforeRelease = async () => {} } = {}) {
    const { workspace, session } = this, { root, node, treeGeneration } = target;
    if (this.disposed || !workspace.isCurrent(root)) throw { code: 'workspaceUnavailable' };
    if (!node || node.id !== nodeId || nodeId === root.rootId) throw { code: 'workspaceNodeUnavailable' };
    if (session.disposed || session.restoring) throw { code: 'documentBusy' };
    const generation = ++this.generation;
    const current = () => !this.disposed && generation === this.generation && workspace.isCurrent(root) && !isCancelled();
    const validTarget = () => {
      if (!current() || workspace.treeGeneration !== treeGeneration || workspace.getNode(nodeId) !== node) return false;
      for (let id = workspace.parents.get(nodeId); id; id = workspace.parents.get(id)) if (!workspace.expanded.has(id)) return false;
      return true;
    };
    const captured = captureTrashDocuments(session);
    const staleResult = error => ({ kind: 'trashed', entry: node, affectedDocumentIds: [], closedDocumentIds: [],
      trashed: false, confirmed: false, warning: null, errors: error ? [error] : [], refreshErrors: [], stale: true });
    let plan, cancelled = false, commitStarted = false, closedDocumentIds = [];
    const pendingRestoreIds = new Set();
    const cancelPlan = async (restoreDocumentIds = []) => {
      if (!plan || typeof plan.operationId !== 'string' || cancelled) return;
      for (const id of restoreDocumentIds) pendingRestoreIds.add(id);
      await workspace.platform.cancelWorkspaceTrash({ workspaceId: root.id, nodeId,
        operationId: plan.operationId, restoreDocumentIds: [...pendingRestoreIds].filter(id => session.entries.has(id)) });
      cancelled = true;
      pendingRestoreIds.clear();
    };
    const result = await session.runFileRename(async () => {
      if (!validTarget()) return staleResult();
      try {
        plan = await workspace.platform.prepareWorkspaceTrash({ workspaceId: root.id, nodeId });
        if (!validTarget()) return staleResult();
        if (plan?.workspaceId !== root.id || plan.nodeId !== nodeId || typeof plan.operationId !== 'string'
          || plan.entry?.id !== nodeId) throw { code: 'workspaceChanged' };
        const ids = validateTrashPlan(session, plan, captured);
        closedDocumentIds = await session.closeWorkspaceTrashDocuments(captured, ids, {
          isCurrent: validTarget, flushBeforeRelease, restoreReleasedDocument: id => cancelPlan([id]),
          onClosed: id => closedDocumentIds.push(id),
        });
        if (!validTarget()) return staleResult();
        assertTrashDocuments(session, captured, ids, new Set(closedDocumentIds));
        commitStarted = true;
        const value = await workspace.platform.trashWorkspaceNode({ workspaceId: root.id, nodeId, operationId: plan.operationId });
        if (value?.workspaceId !== root.id || value.nodeId !== nodeId || value.entry?.id !== nodeId) throw { code: 'workspaceChanged' };
        const warning = value.warning ?? (value.trashed !== true || value.confirmed !== true
          ? { code: 'workspaceTrashIncomplete', detail: node.name } : null);
        const result = { kind: 'trashed', workspaceId: root.id, entry: Object.freeze({ ...value.entry }),
          affectedDocumentIds: value.affectedDocumentIds ?? plan.affectedDocumentIds, closedDocumentIds,
          trashed: value.trashed === true, confirmed: value.confirmed === true, warning,
          errors: warning ? [warning] : [], refreshErrors: [], stale: !current() };
        // A confirmed native commit has already discarded its preparation.
        // A redundant cancellation failure must not overwrite the disk result.
        if (result.trashed && result.confirmed) cancelled = true;
        if (result.trashed && result.confirmed) applyWorkspaceTrashTree(workspace, root, nodeId);
        return result;
      } finally { await cancelPlan(); }
    }).catch(error => {
      if (current() && (commitStarted || validTarget())) throw error;
      return { ...staleResult(error), closedDocumentIds };
    });
    if (!result.stale && result.trashed && result.confirmed && workspace.isCurrent(root)) {
      const refreshed = await Promise.allSettled([Promise.resolve().then(() => workspace.isCurrent(root) ? workspace.refresh() : null),
        Promise.resolve().then(() => workspace.isCurrent(root) ? workspace.refreshIndex() : null)]);
      result.refreshErrors = refreshed.filter(value => value.status === 'rejected').map(value => value.reason);
      result.stale ||= !current();
    }
    if (!result.stale && result.trashed && result.confirmed && !result.errors.length) this.onEvent(result);
    return result;
  }
}
