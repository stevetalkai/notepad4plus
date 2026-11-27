// main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0: WorkspaceManager
// keeps its bounded path index separate from the visible, paged directory tree.
const emptyIndex = (root = null) => ({ workspaceId: root?.id ?? null, revision: null,
  isScanning: false, indexedCount: 0, limit: 50_000, isTruncated: false,
  extensions: [], warnings: [], loading: false, error: null });

export class WorkspaceIndexService {
  constructor(store) {
    this.store = store;
    this.index = emptyIndex();
    this.watchWarning = null;
    this.disposed = false;
    this.searchGeneration = 0;
    this.registered = false;
    this.eventGeneration = 0;
  }

  getSnapshot() {
    return { index: this.index, scanErrors: this.index.warnings.filter((warning) => warning.code !== 'workspaceWatch'),
      watchWarning: this.watchWarning ?? this.index.warnings.find((warning) => warning.code === 'workspaceWatch') ?? null };
  }

  setRoot(root) {
    this.readRequest = null;
    this.treeRequest = null;
    this.searchGeneration += 1;
    this.index = emptyIndex(root);
    this.watchWarning = null;
  }

  startListening() {
    if (this.listening || !this.store.platform.onWorkspaceIndexChange) return;
    this.listening = true;
    Promise.resolve().then(() => this.store.platform.onWorkspaceIndexChange((event) => this.onChange(event)))
      .then(async (release) => {
        if (this.disposed) { release?.(); return; }
        this.releaseListener = release;
        this.registered = true;
        this.watchWarning = null;
        this.store.publish();
        const root = this.store.capture(), eventGeneration = this.eventGeneration, pending = this.readRequest;
        // A response captured before subscription can still say "scanning"
        // after its completion event has already been missed. Catch up once.
        await pending?.promise.catch(() => null);
        if (this.store.isCurrent(root) && eventGeneration === this.eventGeneration
          && (!pending || pending.startedBeforeListening)
          && (this.index.isScanning || this.index.revision === null)) await this.read().catch(() => null);
      }).catch((error) => {
        if (this.disposed) return;
        this.listening = false;
        this.watchWarning = error;
        this.store.publish();
      });
  }

  apply(meta, root) {
    if (!this.store.isCurrent(root) || meta.workspaceId !== root.id) return false;
    if (this.index.revision !== null && meta.revision < this.index.revision) return false;
    this.index = { ...meta, extensions: [...meta.extensions], warnings: [...(meta.warnings ?? [])],
      loading: !!this.readRequest, error: null };
    this.store.publish();
    return true;
  }

  read(rebuild = false) {
    const root = this.store.capture();
    if (!this.store.isCurrent(root)) return Promise.reject({ code: 'workspaceUnavailable' });
    this.startListening();
    if (!this.store.platform.readWorkspaceIndex) return Promise.resolve(this.index);
    if (this.readRequest && (!rebuild || this.readRequest.rebuild)) return this.readRequest.promise;
    const request = { root, rebuild };
    this.readRequest = request;
    this.index = { ...this.index, loading: true, error: null };
    const current = () => this.store.isCurrent(root) && this.readRequest === request;
    request.promise = Promise.resolve().then(() => {
      request.startedBeforeListening = !this.registered;
      return this.store.platform.readWorkspaceIndex({ workspaceId: root.id, rebuild });
    })
      .then((meta) => {
        if (!current()) return null;
        return this.apply(meta, root) ? this.index : null;
      }).catch((error) => {
        if (!current()) return null;
        this.index = { ...this.index, error };
        throw error;
      }).finally(() => {
        if (this.readRequest !== request) return;
        this.readRequest = null;
        this.index = { ...this.index, loading: false };
        this.store.publish();
      });
    this.store.publish();
    return request.promise;
  }

  onChange(event) {
    if (this.disposed) return;
    const root = this.store.capture();
    if (!root || !this.apply(event, root)) return;
    this.eventGeneration += 1;
    if (event.treeChanged) this.refreshTree(root);
  }

  refreshTree(root) {
    if (this.treeRequest?.root === root) { this.treeRequest.pending = true; return; }
    const request = { root, pending: true };
    this.treeRequest = request;
    request.promise = (async () => {
      const existing = this.store.refreshRequest;
      if (existing?.root === root) await existing.promise.catch(() => null);
      while (request.pending && this.store.isCurrent(root)) {
        request.pending = false;
        // A change during an existing refresh schedules one more pass after it.
        await this.store.refresh().catch(() => null);
      }
    })().finally(() => { if (this.treeRequest === request) this.treeRequest = null; });
  }

  async search({ query = '', offset = 0, revision, isCancelled = () => false } = {}) {
    const root = this.store.capture();
    const generation = this.searchGeneration;
    const current = () => this.store.isCurrent(root) && generation === this.searchGeneration && !isCancelled();
    if (!current()) return null;
    if (!this.store.platform.findWorkspaceFiles) throw { code: 'desktopRequired' };
    const expectedRevision = revision ?? this.index.revision;
    const request = { workspaceId: root.id, query, offset };
    if (expectedRevision !== null && expectedRevision !== undefined) request.revision = expectedRevision;
    let result;
    try { result = await this.store.platform.findWorkspaceFiles(request); }
    catch (error) { if (!current()) return null; throw error; }
    if (!current()) return null;
    if (result.workspaceId !== root.id) throw { code: 'workspaceChanged' };
    if ((expectedRevision !== null && expectedRevision !== undefined && result.revision !== expectedRevision)
      || (this.index.revision !== null && this.index.revision !== result.revision)) throw { code: 'workspaceIndexChanged' };
    return result;
  }

  dispose() {
    this.disposed = true;
    this.readRequest = null;
    this.treeRequest = null;
    this.searchGeneration += 1;
    this.releaseListener?.();
  }
}
