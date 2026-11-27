import { annotationVersions, applyAnnotationWorkspaceSnapshot } from './annotationWorkspaceState.js';
import { normalizeBookmarks, normalizeMarkers } from './annotationPersistence.js';

const rows = (value) => ({ bookmarks: normalizeBookmarks(value.bookmarks), markers: normalizeMarkers(value.markers) });
const equalRows = (a, b) => JSON.stringify(rows(a)) === JSON.stringify(rows(b));
const isUnsavedWarning = (warning) => warning.pendingSave === true
  || warning.pendingSave === undefined && warning.code === 'workspaceAnnotationsWrite';
const warningFor = (error) => ({ kind: 'bookmarks', code: error?.code ?? 'workspaceAnnotationsWrite',
  detail: error?.detail ?? error?.message ?? '' });

// Native revisions serialize both annotation files. A late result may never bind a different root.
export class AnnotationWorkspaceService {
  constructor(store, session, workspace, platform) {
    Object.assign(this, { store, session, workspace, platform });
    this.root = undefined;
    this.generation = 0;
    this.revision = null;
    this.files = [];
    this.bindings = new Map();
    this.pendingDocuments = new Set();
    this.unacceptedDocuments = new Set();
    this.pendingMoves = new Map();
    this.pendingClear = false;
    this.unacceptedClear = false;
    this.warnings = [];
    this.lastUnsavedWarnings = [];
    this.jobs = new Map();
    this.running = null;
    this.tail = Promise.resolve();
    this.footprint = '';
    this.disposed = false;
  }

  get loading() { return this.hasJob('read'); }
  get saving() { return this.hasJob('write') || this.hasJob('move') || this.hasJob('clear'); }
  hasJob(kind) {
    return this.running?.generation === this.generation && this.running.kind === kind
      || [...this.jobs.values()].some((job) => job.generation === this.generation && job.kind === kind);
  }
  current(task) { return !this.disposed && task.generation === this.generation && task.root === this.root
    && this.workspace.isCurrent(task.root); }

  synchronizeWorkspace() {
    const root = this.workspace.capture();
    if (this.root === root) return;
    this.root = root;
    this.generation += 1;
    this.revision = null;
    this.files = [];
    this.bindings.clear();
    this.pendingDocuments.clear();
    this.unacceptedDocuments.clear();
    this.pendingMoves.clear();
    this.pendingClear = false;
    this.unacceptedClear = false;
    this.warnings = [];
    this.store.setWorkspace(root);
    if (root) this.read().catch(() => {});
  }

  synchronizeDocuments() {
    const footprint = JSON.stringify([...this.session.entries].map(([id, entry]) => [id, entry.metadata.path, entry.metadata.version]));
    if (footprint === this.footprint) return;
    this.footprint = footprint;
    if (this.root) this.read().catch(() => {});
  }

  enqueue(key, kind, execute) {
    const identifier = `${this.generation}:${key}`, previous = this.jobs.get(identifier);
    if (previous) return previous.promise;
    const task = { generation: this.generation, root: this.root, kind };
    const promise = this.tail.then(async () => {
      this.jobs.delete(identifier);
      if (!this.current(task)) return;
      this.running = task;
      this.store.publish();
      try { return await execute(task); }
      catch (error) {
        if (this.current(task)) {
          this.warnings = [warningFor(error)];
          this.store.publish();
        }
        throw error;
      } finally {
        if (this.running === task) this.running = null;
        this.store.publish();
      }
    });
    task.promise = promise;
    this.jobs.set(identifier, task);
    this.tail = promise.catch(() => {});
    this.store.publish();
    return promise;
  }

  read() {
    if (!this.root) return Promise.resolve();
    return this.enqueue('read', 'read', async (task) => {
      if (!await this.refresh(task)) return;
      this.schedulePending();
    });
  }

  async refresh(task) {
    const captured = annotationVersions(this.store);
    const result = await this.platform.readWorkspaceAnnotations(task.root.id);
    if (!this.current(task)) return false;
    this.apply(result, task, captured);
    return true;
  }

  apply(result, task, captured) {
    if (!this.current(task)) return false;
    if (result.workspaceId !== task.root.id || result.rootPath !== task.root.path) throw { code: 'workspaceChanged' };
    this.revision = result.revision;
    this.files = result.files;
    this.bindings = new Map(result.files.filter((file) => file.documentId).map((file) => [file.documentId, file]));
    this.warnings = result.warnings ?? [];
    // Both data files contain all roots. Closing one root does not prove its failed write reached disk.
    this.lastUnsavedWarnings = this.warnings.filter(isUnsavedWarning);
    const visible = this.pendingClear ? { ...result, files: result.files.map((file) => ({ ...file, bookmarks: [] })) } : result;
    applyAnnotationWorkspaceSnapshot(this.store, visible, captured);
    for (const [id, file] of this.bindings) {
      const record = this.store.documents.get(id);
      if (record?.identity.path === file.path && !equalRows(record.controller.getSnapshot(), file)) {
        this.pendingDocuments.add(id);
        this.unacceptedDocuments.add(id);
      }
    }
    for (const id of this.pendingDocuments) {
      const move = this.pendingMoves.get(id);
      if (!this.bindings.has(id) && (!move || !move.recordId && !this.files.some((file) => file.path === move.sourcePath))) {
        this.pendingDocuments.delete(id);
        this.unacceptedDocuments.delete(id);
        this.pendingMoves.delete(id);
      }
    }
    return true;
  }

  queueDocument(record) {
    if (!this.root || !record.identity.path) return;
    const id = record.identity.documentId;
    if (this.revision !== null && !this.bindings.has(id) && !this.pendingMoves.has(id)) return;
    this.pendingDocuments.add(id);
    this.unacceptedDocuments.add(id);
    if (this.revision !== null) this.schedulePending();
  }

  queueMove(record, sourcePath) {
    if (!this.root || !sourcePath || sourcePath === record.identity.path) return;
    const id = record.identity.documentId;
    const source = this.bindings.get(id)?.path === sourcePath ? this.bindings.get(id)
      : this.files.find((file) => file.path === sourcePath);
    const previous = this.pendingMoves.get(id);
    this.pendingMoves.set(id, { sourcePath: previous?.sourcePath ?? sourcePath,
      recordId: previous?.recordId ?? source?.recordId ?? null });
    this.pendingDocuments.add(id);
    this.unacceptedDocuments.add(id);
    if (this.revision !== null) this.schedulePending();
  }

  schedulePending() {
    if (this.revision === null || !this.root) return;
    for (const id of this.pendingDocuments) {
      const move = this.pendingMoves.get(id);
      if (!move && !this.bindings.has(id)) continue;
      this.enqueue(`document:${id}`, move ? 'move' : 'write', (task) => this.write(id, task)).catch(() => {});
    }
  }

  async write(id, task, retried = false) {
    const record = this.store.documents.get(id), entry = this.session.entries.get(id);
    if (!record || !entry || record.model !== entry.buffer) { this.pendingDocuments.delete(id); return; }
    const move = this.pendingMoves.get(id), binding = this.bindings.get(id);
    const source = move && (move.recordId ?? this.files.find((file) => file.path === move.sourcePath)?.recordId);
    const recordId = source ?? binding?.recordId;
    if (!recordId || !source && binding.path !== record.identity.path) return;
    const captured = annotationVersions(this.store), sent = record.controller.getSnapshot(), sentPath = record.identity.path;
    const request = { workspaceId: task.root.id, revision: this.revision, recordId, documentId: id,
      version: entry.metadata.version, ...rows(sent) };
    let result;
    try {
      result = await (source ? this.platform.moveDocumentAnnotations(request) : this.platform.writeDocumentAnnotations(request));
    } catch (error) {
      if (!retried && this.current(task) && ['workspaceAnnotationsChanged', 'externalChange', 'workspaceAnnotationMissing'].includes(error?.code)) {
        if (await this.refresh(task)) return this.write(id, task, true);
      }
      throw error;
    }
    if (!this.current(task)) return;
    if (move && this.pendingMoves.get(id) === move) this.pendingMoves.delete(id);
    // Accepted changes are already in native memory even when a disk warning is returned.
    const unchanged = captured.get(id).revision === record.localRevision && record.identity.path === sentPath;
    if (unchanged && !result.warnings?.length) this.pendingDocuments.delete(id);
    if (unchanged) this.unacceptedDocuments.delete(id);
    this.apply(result, task, captured);
    // Only a new local edit during this write starts another write; warnings wait for explicit retry.
    if (!unchanged) this.schedulePending();
  }

  clearBookmarks(target) {
    if (target.workspace !== this.root || !this.workspace.isCurrent(target.workspace)) return Promise.reject({ code: 'workspaceChanged' });
    this.pendingClear = true;
    this.unacceptedClear = true;
    return this.enqueue('clear', 'clear', async (task) => {
      if (this.revision === null) {
        const result = await this.platform.readWorkspaceAnnotations(task.root.id);
        if (!this.current(task)) return;
        this.apply(result, task, annotationVersions(this.store));
      }
      const captured = annotationVersions(this.store);
      const result = await this.platform.clearWorkspaceBookmarks({ workspaceId: task.root.id, revision: this.revision });
      if (!this.current(task)) return;
      this.pendingClear = !!result.warnings?.length;
      this.unacceptedClear = false;
      this.apply(result, task, captured);
      // Marks added after the user confirmed the clear remain visible and are saved next.
      this.schedulePending();
    });
  }

  async retry() {
    if (!this.root) return;
    const target = { root: this.root, generation: this.generation };
    try {
      await this.read();
      if (!this.current(target)) return;
      if (this.pendingClear) await this.clearBookmarks({ workspace: target.root });
      this.schedulePending();
      await this.flush();
      if (!this.current(target)) return;
      if (this.warnings.length && this.platform.retryWorkspaceAnnotations) {
        await this.enqueue('retry', 'write', async (task) => {
          const captured = annotationVersions(this.store);
          const result = await this.platform.retryWorkspaceAnnotations({ workspaceId: task.root.id, revision: this.revision });
          if (!this.current(task)) return;
          this.apply(result, task, captured);
          this.schedulePending();
        });
        await this.flush();
      }
    } catch { /* A retry leaves the error visible and never discards current model marks. */ }
  }

  async flush({ beforeRelease = false, beforeQuit = false } = {}) {
    // Reading membership can enqueue writes, so waiting for one existing promise is insufficient.
    let pending;
    do { pending = this.tail; await pending; } while (pending !== this.tail);
    if (beforeRelease && (this.unacceptedDocuments.size || this.unacceptedClear)) {
      throw { code: this.warnings[0]?.code ?? 'workspaceAnnotationsWrite', detail: this.warnings[0]?.detail ?? '' };
    }
    const unsaved = this.lastUnsavedWarnings[0] ?? this.warnings.find(isUnsavedWarning);
    if (beforeQuit && unsaved) throw unsaved;
    return this.warnings;
  }

  dispose() { this.disposed = true; this.generation += 1; this.jobs.clear(); }
}
