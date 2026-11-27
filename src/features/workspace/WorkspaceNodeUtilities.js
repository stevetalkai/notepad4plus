import { applyWorkspaceCollapseTree } from './workspaceCollapseTree.js';

// Use registered node IDs for system operations. Display paths may be lossy,
// so only native-returned text is written to the system clipboard.
export class WorkspaceNodeUtilities {
  constructor({ workspace, onEvent = () => {} }) {
    Object.assign(this, { workspace, onEvent });
    this.generation = 0;
    this.disposed = false;
    this.leases = new Set();
  }

  cancel = () => { this.generation += 1; for (const dispose of this.leases) dispose(); };
  dispose = () => { this.disposed = true; this.cancel(); };
  begin(nodeId) {
    return { root: this.workspace.capture(), node: this.workspace.getNode(nodeId),
      treeGeneration: this.workspace.treeGeneration };
  }

  capture(nodeId, target, isCancelled) {
    const { workspace } = this, { root, node, treeGeneration } = target;
    if (this.disposed || !workspace.isCurrent(root)) throw { code: 'workspaceUnavailable' };
    if (!node || node.id !== nodeId || nodeId === root.rootId) throw { code: 'workspaceNodeUnavailable' };
    this.cancel();
    const generation = this.generation;
    const valid = () => {
      if (this.disposed || generation !== this.generation || !workspace.isCurrent(root) || isCancelled()
        || workspace.treeGeneration !== treeGeneration || workspace.getNode(nodeId) !== node) return false;
      for (let id = workspace.parents.get(nodeId); id; id = workspace.parents.get(id)) {
        if (!workspace.expanded.has(id)) return false;
      }
      return true;
    };
    let changed = !valid();
    const unsubscribe = workspace.subscribe(() => { if (!valid()) changed = true; });
    const dispose = () => { unsubscribe(); this.leases.delete(dispose); };
    this.leases.add(dispose);
    return { root, node, current: () => !changed && valid(), dispose };
  }

  async run(nodeId, kind, { target = this.begin(nodeId), isCancelled = () => false } = {}, textKind) {
    const lease = this.capture(nodeId, target, isCancelled), { root, node } = lease;
    const result = { kind, workspaceId: root.id, nodeId, entry: node, stale: false, errors: [] };
    if (textKind) Object.assign(result, { text: null, written: false });
    try {
      if (!lease.current()) return null;
      const platform = this.workspace.platform;
      const method = textKind ? platform.readWorkspaceNodeText : platform.showWorkspaceNode;
      if (!method || textKind && !platform.writeClipboardText) throw { code: 'desktopRequired' };
      let value;
      try { value = await method.call(platform, { workspaceId: root.id, nodeId, ...(textKind ? { kind: textKind } : {}) }); }
      catch (error) {
        if (!lease.current()) return { ...result, stale: true, errors: [error] };
        throw error;
      }
      if (!lease.current()) return { ...result, stale: true };
      if (value?.workspaceId !== root.id || value.nodeId !== nodeId || value.entry?.id !== nodeId
        || value.entry.name !== node.name || value.entry.path !== node.path || value.entry.isDirectory !== node.isDirectory
        || (textKind ? typeof value.text !== 'string' : !['selectionRequested', 'parentOpened'].includes(value.mode))) {
        throw { code: 'workspaceChanged' };
      }
      result.entry = Object.freeze({ ...value.entry });
      if (textKind) {
        result.text = value.text;
        try { await platform.writeClipboardText({ text: value.text, columnBlockLineCount: null }); }
        catch (error) {
          if (!lease.current()) return { ...result, stale: true, errors: [error] };
          throw error;
        }
        // A submitted clipboard write may already have happened. Cancellation
        // suppresses the old status, without claiming to undo that system write.
        result.written = true;
      } else result.mode = value.mode;
      result.stale = !lease.current();
      if (!result.stale) this.onEvent(result);
      return result;
    } finally { lease.dispose(); }
  }

  readText(nodeId, textKind, options) {
    if (!['path', 'name'].includes(textKind)) return Promise.reject({ code: 'workspaceNodeUnavailable' });
    return this.run(nodeId, textKind === 'path' ? 'copiedPath' : 'copiedName', options, textKind);
  }

  show = (nodeId, options) => this.run(nodeId, 'shown', options);

  async collapse(nodeId, { target = this.begin(nodeId), isCancelled = () => false } = {}) {
    const lease = this.capture(nodeId, target, isCancelled), { root, node } = lease;
    try {
      if (!node.isDirectory) throw { code: 'workspaceNodeUnavailable' };
      if (!lease.current()) return null;
      const collapsedDirectoryIds = applyWorkspaceCollapseTree(this.workspace, root, nodeId);
      const result = { kind: 'collapsed', workspaceId: root.id, nodeId, entry: node, collapsedDirectoryIds,
        stale: !lease.current(), errors: [] };
      if (!result.stale) this.onEvent(result);
      return result;
    } finally { lease.dispose(); }
  }
}
