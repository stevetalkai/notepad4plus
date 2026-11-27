// The native index searches every indexed path. Only its result pages enter the UI.
export class WorkspaceLocatorStore {
  constructor(workspace) {
    this.workspace = workspace;
    this.root = workspace.capture();
    this.listeners = new Set();
    this.sequence = 0;
    this.disposed = false;
    this.stamp = null;
    this.scanPending = false;
    this.state = Object.freeze({ query: '', entries: [], total: 0, revision: null,
      hasMore: false, loading: false, error: null, generation: 0 });
    this.unsubscribe = workspace.subscribe(() => this.indexChanged());
  }

  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  getSnapshot = () => this.state;
  publish(patch) {
    if (this.disposed) return;
    this.state = Object.freeze({ ...this.state, ...patch });
    for (const listener of this.listeners) listener();
  }
  current(sequence) { return !this.disposed && sequence === this.sequence && this.workspace.isCurrent(this.root); }
  async initialize() {
    try { await this.workspace.readIndex(); }
    catch (error) { if (!this.disposed) this.publish({ error }); }
    this.indexChanged();
  }
  indexChanged() {
    if (this.disposed) return;
    if (!this.workspace.isCurrent(this.root)) {
      this.sequence++;
      this.publish({ entries: [], total: 0, hasMore: false, loading: false, error: { code: 'workspaceChanged' } });
      return;
    }
    const index = this.workspace.getSnapshot().index;
    if (!index) return;
    if (index.isScanning) { this.scanPending = true; return; }
    if (index.loading) return;
    const stamp = `${index.revision}:${index.isScanning}:${index.error?.code ?? ''}`;
    if (stamp === this.stamp && !this.scanPending) return;
    this.scanPending = false;
    this.stamp = stamp;
    if (index.error) this.publish({ error: index.error });
    else void this.search(this.state.query);
  }
  setQuery(query) { return this.search(query); }
  async search(query = this.state.query, append = false, retried = false) {
    if (!this.workspace.isCurrent(this.root) || this.disposed) return null;
    const sequence = ++this.sequence;
    const prior = this.state;
    this.publish({ query, loading: true, error: null,
      ...(append ? {} : { entries: [], total: 0, hasMore: false, generation: prior.generation + 1 }) });
    try {
      const result = await this.workspace.search({ query, offset: append ? prior.entries.length : 0,
        revision: append ? prior.revision : undefined, isCancelled: () => !this.current(sequence) });
      if (!this.current(sequence) || !result) return null;
      this.publish({ entries: Object.freeze(append ? [...prior.entries, ...result.entries] : result.entries),
        revision: result.revision, total: result.total, hasMore: result.hasMore, loading: false });
      return result;
    } catch (error) {
      if (!this.current(sequence)) return null;
      if (error.code === 'workspaceIndexChanged' && !retried) {
        try { await this.workspace.readIndex(); }
        catch (readError) { if (this.current(sequence)) this.publish({ loading: false, error: readError }); return null; }
        if (this.current(sequence)) return this.search(query, false, true);
        return null;
      }
      this.publish({ loading: false, error });
      return null;
    }
  }
  loadMore() { return this.state.hasMore && !this.state.loading ? this.search(this.state.query, true) : Promise.resolve(null); }
  async retry() {
    if (!this.workspace.isCurrent(this.root) || this.disposed) return;
    try { await this.workspace.refreshIndex(); }
    catch (error) {
      if (this.workspace.isCurrent(this.root) && !this.disposed) this.publish({ error });
      return;
    }
    if (!this.workspace.isCurrent(this.root) || this.disposed) return;
    if (!this.workspace.getSnapshot().index?.isScanning) await this.search();
  }
  dispose() {
    this.disposed = true; this.sequence++; this.unsubscribe(); this.listeners.clear();
  }
}
