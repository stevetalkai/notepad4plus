import { captureWorkspaceComparison } from './workspaceComparison.js';

// A baseline belongs to one native directory session. Display paths never
// transfer its identity to a replacement node, even at the same location.
export class WorkspaceComparisonController {
  constructor({ workspace }) {
    this.workspace = workspace;
    this.baseline = null;
    this.baselineRoot = null;
    this.status = null;
    this.statusRoot = null;
    this.comparing = false;
    this.request = 0;
    this.disposed = false;
    this.listeners = new Set();
    this.snapshot = this.makeSnapshot();
    this.unsubscribe = workspace?.subscribe(() => this.synchronize());
  }

  makeSnapshot() { return { baseline: this.baseline, status: this.status, comparing: this.comparing }; }
  getSnapshot = () => this.snapshot;
  subscribe = (listener) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  publish() {
    if (this.disposed) return;
    this.snapshot = this.makeSnapshot();
    this.listeners.forEach((listener) => listener());
  }

  currentLeaf(root, id, captured) {
    if (this.disposed || !this.workspace?.isCurrent(root)) return false;
    const node = this.workspace.getNode(id);
    return !!node && !node.isDirectory && (!captured || (node.name === captured.name && node.path === captured.path));
  }

  synchronize() {
    if (this.statusRoot && !this.workspace?.isCurrent(this.statusRoot)) this.clear();
    if (this.baseline && !this.currentLeaf(this.baselineRoot, this.baseline.nodeId, this.baseline)) this.clear();
    // A completed comparison owns only strings. Tree/root changes invalidate
    // requests and the baseline, but do not close an already displayed diff.
    if (this.pending && !this.currentLeaf(this.pending.root, this.pending.node.id, this.pending.node)) this.cancel();
  }

  mark = (nodeId) => {
    const root = this.workspace?.capture();
    if (this.disposed || !this.workspace?.isCurrent(root)) throw { code: 'workspaceUnavailable' };
    const node = this.workspace.getNode(nodeId);
    if (!node || node.isDirectory) throw { code: 'workspaceNodeUnavailable' };
    this.cancel();
    this.baselineRoot = root;
    this.baseline = Object.freeze({ workspaceId: root.id, nodeId, name: node.name, path: node.path });
    this.status = Object.freeze({ kind: 'marked', name: node.name });
    this.statusRoot = root;
    this.publish();
    return this.baseline;
  };

  cancel = () => {
    this.request += 1;
    this.pending = null;
    this.comparing = false;
    this.publish();
  };

  clear = ({ preserveStatus = false } = {}) => {
    this.baseline = null;
    this.baselineRoot = null;
    if (!preserveStatus) { this.status = null; this.statusRoot = null; }
    this.cancel();
  };

  capture = async (nodeId, { isCurrent = () => true } = {}) => {
    this.synchronize();
    const baseline = this.baseline, root = this.baselineRoot;
    if (!baseline || !this.currentLeaf(root, baseline.nodeId, baseline)) throw { code: 'workspaceNodeUnavailable' };
    const target = this.workspace.getNode(nodeId);
    if (!target || target.isDirectory || nodeId === baseline.nodeId) throw { code: 'workspaceNodeUnavailable' };
    if (!this.workspace.platform.previewWorkspaceComparison) throw { code: 'desktopRequired' };
    const node = { id: nodeId, name: target.name, path: target.path };
    const request = ++this.request;
    this.pending = { root, node };
    this.comparing = true;
    this.publish();
    const unchanged = () => request === this.request && this.baseline === baseline
      && this.currentLeaf(root, baseline.nodeId, baseline) && this.currentLeaf(root, nodeId, node) && isCurrent();
    try {
      const result = await this.workspace.platform.previewWorkspaceComparison({
        workspaceId: root.id, baselineNodeId: baseline.nodeId, nodeId,
      });
      if (!unchanged()) return null;
      const snapshot = captureWorkspaceComparison(result, root, baseline.nodeId, nodeId);
      this.clear({ preserveStatus: true });
      return snapshot;
    } catch (error) {
      if (!unchanged()) return null;
      throw error;
    } finally {
      if (request === this.request) {
        this.pending = null;
        this.comparing = false;
        this.publish();
      }
    }
  };

  dispose = () => {
    if (this.disposed) return;
    this.clear();
    this.disposed = true;
    this.unsubscribe?.();
    this.listeners.clear();
  };
}
