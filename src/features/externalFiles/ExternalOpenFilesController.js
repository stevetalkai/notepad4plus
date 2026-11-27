import { externalOpenFiles, releaseUnacceptedExternalDocument } from './externalOpenFiles.js';

// The native queue owns the files. A notification only asks us to reread it;
// a file stays queued until the user has handled it and finish succeeds.
export class ExternalOpenFilesController {
  constructor({ session, packageController, getBlocked, onError, onDocumentOpening = () => {}, onDocumentOpened = () => {},
    openWorkspace = async () => { throw { code: 'externalOpenUnavailable' }; }, onNotice = () => {} }) {
    Object.assign(this, { session, packageController, getBlocked, onError, onDocumentOpening, onDocumentOpened, openWorkspace, onNotice });
    this.platform = session.platform;
    this.snapshot = { busy: false, pendingCount: 0 };
    this.listeners = new Set(); this.queue = []; this.active = null;
    this.disposed = false; this.subscribed = false; this.connecting = null; this.unlisten = null;
    this.pumping = false; this.scheduled = false; this.refreshRequested = true;
    this.retrySuspended = false; this.retrySawIdle = false; this.lastBlocked = false;
  }
  getSnapshot = () => this.snapshot;
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  publish(patch) {
    if (this.disposed || Object.entries(patch).every(([key, value]) => this.snapshot[key] === value)) return;
    this.snapshot = { ...this.snapshot, ...patch }; this.listeners.forEach(listener => listener());
  }
  blocked() { return this.session.disposed || this.getBlocked(); }
  connect = () => {
    if (this.disposed || this.subscribed) return Promise.resolve();
    if (this.connecting) return this.connecting;
    this.removeSession ??= this.session.subscribe(this.reconcile);
    this.removePackage ??= this.packageController.subscribe(this.reconcile);
    this.connecting = this.subscribeNative().finally(() => { this.connecting = null; });
    return this.connecting;
  };
  async subscribeNative() {
    try {
      const unlisten = await this.platform.onExternalOpenFiles(this.changed);
      if (this.disposed) { unlisten(); return; }
      this.unlisten = unlisten; this.subscribed = true;
      this.schedule();
    } catch (error) {
      if (!this.disposed) { this.publish({ busy: true }); await this.report(error); this.suspend(); this.publish({ busy: false }); }
    }
  }
  changed = () => {
    if (this.disposed) return;
    this.refreshRequested = true; this.retrySuspended = false; this.schedule();
  };
  suspend() { this.retrySuspended = true; this.retrySawIdle = false; }
  retry = () => {
    if (this.disposed) return;
    this.retrySuspended = false;
    if (!this.subscribed) void this.connect();
    else this.schedule();
  };
  reconcile = () => {
    if (this.disposed) return;
    const blocked = this.blocked();
    if (this.retrySuspended) {
      // Closing the error itself must not create an immediate failure loop.
      // A later notification or a subsequent occupied -> idle change retries.
      if (!blocked && !this.retrySawIdle) this.retrySawIdle = true;
      else if (this.retrySawIdle && this.lastBlocked && !blocked) this.retry();
    }
    this.lastBlocked = blocked; this.schedule();
  };
  schedule() {
    if (this.disposed || this.scheduled || this.pumping || !this.subscribed || this.retrySuspended) return;
    if (!this.active && !this.refreshRequested && !this.queue.length) return;
    this.scheduled = true;
    queueMicrotask(() => { this.scheduled = false; void this.pump(); });
  }
  async report(error, item = null) {
    if (!this.disposed) await this.onError({ code: typeof error?.code === 'string' ? error.code : 'externalOpenUnavailable',
      ...(item ? { detail: item.fileName } : {}) });
  }
  acknowledge(active, outcome) {
    if (this.disposed) {
      // A confirmed library write may finish after unmount. Do not import that
      // same native item again; a late read/cancel never consumes the queue.
      if (outcome === 'imported') void this.platform.finishExternalFile(active.item.id).catch(() => {});
      return;
    }
    if (this.active !== active) return;
    active.phase = 'acknowledged'; this.schedule();
  }
  async readDocument(active) {
    active.existingIds = new Set(this.session.entries.keys());
    this.onDocumentOpening();
    const file = await this.platform.openExternalDocument(active.item.id);
    if (this.disposed || this.session.disposed) {
      await releaseUnacceptedExternalDocument(this.session, file, active.existingIds);
      return;
    }
    if (!file || typeof file.id !== 'string' || !file.id || typeof file.name !== 'string') {
      await releaseUnacceptedExternalDocument(this.session, file, active.existingIds);
      throw { code: 'externalOpenUnavailable' };
    }
    active.file = file; active.phase = 'documentReady';
  }
  async acceptDocument(active) {
    const file = active.file;
    // Ownership passes to acceptFiles synchronously. That method releases a
    // rejected new registration itself, and never replaces an existing model.
    active.file = null;
    const errors = await this.session.acceptFiles([file]);
    active.phase = 'acknowledged';
    if (!this.disposed && !this.session.disposed && this.session.entries.has(file.id)) this.onDocumentOpened();
    for (const error of errors) { if (!this.disposed) await this.report(error, active.item); }
  }
  async readItem(active) {
    try {
      if (active.item.kind === 'document') await this.readDocument(active);
      else if (active.item.kind === 'directory') {
        await this.openWorkspace(active.item.id);
        active.phase = 'acknowledged';
      } else if (active.item.kind === 'skippedDirectory') {
        // One notice for the folders of the same request, as in fixed main.
        if (!this.skippedNotice) {
          const count = this.queue.filter(file => file.kind === 'skippedDirectory').length;
          this.onNotice('app.drag_includes_placeholder_directories_directory_import_is_not_supported', { count });
        }
        this.skippedNotice = true;
        active.phase = 'acknowledged';
      }
      else {
        const opened = await this.packageController.external(active.item.id, outcome => this.acknowledge(active, outcome));
        if (!this.disposed) active.phase = opened ? 'confirmation' : 'unstarted';
      }
    } catch (error) {
      if (!this.disposed && !this.session.disposed) { await this.report(error, active.item); active.phase = 'acknowledged'; }
    }
  }
  async pump() {
    if (this.disposed || this.pumping || !this.subscribed || this.retrySuspended || this.blocked()) return;
    this.pumping = true;
    try {
      while (!this.disposed && !this.retrySuspended && !this.blocked()
        && (this.active || this.refreshRequested || this.queue.length)) {
        const active = this.active;
        if (active?.phase === 'confirmation') break;
        const next = active?.item ?? this.queue[0];
        if ((!active || active.phase === 'unstarted') && next?.kind === 'scriptPackage' && this.packageController.unavailable()) break;
        this.publish({ busy: true });
        if (active?.phase === 'documentReady') {
          try { await this.acceptDocument(active); }
          catch (error) { if (!this.disposed) { await this.report(error, active.item); active.phase = 'acknowledged'; } }
        } else if (active?.phase === 'acknowledged') {
          try {
            await this.platform.finishExternalFile(active.item.id);
            if (this.disposed) break;
            this.active = null; this.queue = this.queue.filter(file => file.id !== active.item.id);
            this.refreshRequested = true;
            this.publish({ pendingCount: this.queue.length });
          } catch (error) { await this.report(error, active.item); this.suspend(); }
        } else if (this.refreshRequested) {
          this.refreshRequested = false;
          try {
            const files = externalOpenFiles(await this.platform.listExternalOpenFiles());
            if (this.disposed) break;
            if (!files.some(file => file.kind === 'skippedDirectory')) this.skippedNotice = false;
            this.queue = files; this.publish({ pendingCount: files.length });
          } catch (error) { this.refreshRequested = true; await this.report(error); this.suspend(); }
        } else {
          if (!this.queue.length) break;
          this.active ??= { item: this.queue[0], phase: 'unstarted', file: null };
          await this.readItem(this.active);
          if (this.active.phase === 'unstarted') break;
        }
        this.publish({ busy: false });
      }
    } finally { this.pumping = false; this.publish({ busy: false }); }
  }
  dispose = () => {
    if (this.disposed) return;
    this.disposed = true; this.unlisten?.(); this.removeSession?.(); this.removePackage?.();
    const active = this.active;
    if (active?.file) void releaseUnacceptedExternalDocument(this.session, active.file, active.existingIds).catch(() => {});
    this.listeners.clear();
  };
}
