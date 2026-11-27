import { captureWorkspaceFileIntent } from './workspaceFileOperationTarget.js';
import { openCreatedWorkspaceDocument } from './openCreatedWorkspaceDocument.js';

// main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0:
// createFileInWorkspace / duplicateFileInWorkspace create real disk files.
// Only creation opens a document; neither action expands or reveals tree rows.
export class WorkspaceFileOperations {
  constructor({ workspace, session, openDocument = openCreatedWorkspaceDocument, onEvent = () => {} }) {
    Object.assign(this, { workspace, session, openDocument, onEvent });
    this.generation = 0;
    this.disposed = false;
  }

  cancel = () => { this.generation += 1; };
  dispose = () => { this.disposed = true; this.cancel(); };
  create = (directoryId = this.workspace.capture()?.rootId, options) => this.run('created', directoryId, options);
  duplicate = (nodeId, options) => this.run('duplicated', nodeId, options);

  async run(kind, nodeId, { isCancelled = () => false } = {}) {
    const { workspace, session } = this;
    const root = workspace.capture();
    if (this.disposed || !workspace.isCurrent(root)) throw { code: 'workspaceUnavailable' };
    if (session.disposed || session.restoring) throw { code: 'documentBusy' };
    const node = workspace.getNode(nodeId);
    if (!node || !!node.isDirectory !== (kind === 'created')) throw { code: 'workspaceNodeUnavailable' };
    const target = { id: node.id, name: node.name, path: node.path, isDirectory: node.isDirectory };
    const generation = ++this.generation;
    const current = () => !this.disposed && generation === this.generation && workspace.isCurrent(root) && !isCancelled();
    const validTarget = () => {
      const value = workspace.getNode(target.id);
      return value && value.name === target.name && value.path === target.path && value.isDirectory === target.isDirectory;
    };
    const intent = kind === 'created' ? captureWorkspaceFileIntent(session) : null;
    let finalIntent;
    try {
      if (!current()) return null;
      // Native failures propagate unchanged, including permission and read-only
      // directory errors. The frontend never writes or copies document text.
      let value;
      try {
        value = await (kind === 'created'
          ? workspace.platform.createWorkspaceFile({ workspaceId: root.id, directoryId: nodeId })
          : workspace.platform.duplicateWorkspaceFile({ workspaceId: root.id, nodeId }));
      } catch (error) {
        if (!current() || !validTarget() || intent && !intent.isCurrent()) {
          return { kind, workspaceId: root.id, parentId: null, entry: null, opened: false, documentId: null,
            errors: [error], refreshErrors: [], stale: true };
        }
        throw error;
      }
      const stale = !current() || !validTarget() || !!intent && !intent.isCurrent();
      if (value?.workspaceId !== root.id || typeof value.parentId !== 'string'
        || !value.entry?.id || typeof value.entry.name !== 'string' || typeof value.entry.path !== 'string'
        || value.entry.isDirectory !== false) {
        const error = { code: 'workspaceChanged' };
        if (stale) return { kind, workspaceId: root.id, parentId: null, entry: null, opened: false, documentId: null,
          errors: [error], refreshErrors: [], stale: true };
        throw error;
      }
      const result = { kind, workspaceId: value.workspaceId, parentId: value.parentId,
        entry: Object.freeze({ ...value.entry }), opened: false, documentId: null, errors: [], refreshErrors: [],
        stale };
      if (!workspace.isCurrent(root)) return result;
      // Even a superseded operation left a real file. Refresh only its still
      // current root, preserving the store's loaded page sizes and expansion.
      const refreshing = Promise.allSettled([Promise.resolve().then(() => workspace.refresh()),
        Promise.resolve().then(() => workspace.refreshIndex())]);
      if (kind === 'created' && !result.stale) {
        intent.dispose();
        try {
          const opened = await this.openDocument({ session, workspace, root, entry: result.entry, isCurrent: current });
          if (opened) Object.assign(result, opened);
          else result.stale = true;
        } catch (error) { result.errors.push(error); }
        finalIntent = captureWorkspaceFileIntent(session);
      }
      result.refreshErrors = (await refreshing).filter(value => value.status === 'rejected').map(value => value.reason);
      result.stale ||= !current() || !!finalIntent && !finalIntent.isCurrent();
      if (!result.stale) this.onEvent(result);
      return result;
    } finally { intent?.dispose(); finalIntent?.dispose(); }
  }
}
