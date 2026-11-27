import { AnnotationPersistence } from './annotationPersistence.js';
import { createDocumentAnnotations } from './documentAnnotations.js';

import { documentWorkspaceIdentity, setAnnotationWorkspace, recordInitialAnnotationOperation } from './annotationWorkspaceState.js';
import { AnnotationWorkspaceService } from './AnnotationWorkspaceService.js';

const sameIdentity = (a, b) => a.path === b.path && a.workspaceRoot === b.workspaceRoot;

export class AnnotationStore {
  constructor({ storage, labels = {} } = {}) {
    this.persistence = new AnnotationPersistence({ storage });
    this.labels = labels;
    this.documents = new Map();
    this.listeners = new Set();
    this.workspace = null;
    this.workspaceRoot = null;
    this.workspaceConfigured = false;
    this.memberships = new Map();
    this.workspaceFiles = new Map();
    this.suppressWrites = 0;
    this.snapshot = { documents: [], warning: this.persistence.warning, warnings: [],
      workspaceLoading: false, workspaceSaving: false, workspaceReady: true, workspace: null };
  }

  subscribe = (listener) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  getSnapshot = () => this.snapshot;
  publish() {
    this.snapshot = { documents: [...this.documents.values()].map((record) => ({
      ...record.identity, ...record.controller.getSnapshot(),
    })), warning: this.persistence.warning ?? this.workspaceService?.warnings[0] ?? null,
      warnings: this.workspaceService?.warnings ?? [], workspaceLoading: this.workspaceService?.loading ?? false,
      workspaceSaving: this.workspaceService?.saving ?? false,
      workspaceReady: !this.workspaceService?.root || this.workspaceService.revision !== null, workspace: this.workspace };
    this.listeners.forEach((listener) => listener());
  }

  ensureDocument(documentId, model, { path = null, name = '', workspaceRoot = null, relativePath = null } = {}) {
    if (!model || model.isDisposed?.()) return null;
    const identity = documentWorkspaceIdentity(this, documentId, { path, name, workspaceRoot, relativePath });
    let record = this.documents.get(documentId);
    if (record?.model === model) {
      const changed = !sameIdentity(record.identity, identity);
      if (changed) {
        const source = record.identity;
        this.persistence.move(source, identity, record.controller.getSnapshot());
        record.identity = identity;
        if (source.path !== identity.path) this.workspaceService?.queueMove(record, source.path);
      }
      const renamed = record.identity.name !== name || record.identity.relativePath !== relativePath;
      record.identity = identity;
      if (changed || renamed) this.publish();
      return record;
    }
    const initial = record?.controller.getSnapshot() ?? this.persistence.get(identity);
    if (record && !sameIdentity(record.identity, identity)) this.persistence.move(record.identity, identity, initial);
    record?.controller.dispose();
    record?.disposeListener?.dispose();
    record = { identity, model, localRevision: record?.localRevision ?? 0,
      kindRevisions: record?.kindRevisions ?? { bookmarks: 0, markers: 0 },
      initialOperations: record?.initialOperations ?? { bookmarks: new Map(), markers: new Map() },
      initialClears: record?.initialClears ?? new Set(),
      initializedKinds: record?.initializedKinds ?? new Set(['bookmarks', 'markers'].filter((field) => initial[field]?.length)) };
    this.installController(record, initial);
    this.documents.set(documentId, record);
    record.disposeListener = model.onWillDispose?.(() => this.forgetDocument(documentId));
    this.persistence.set(identity, record.controller.getSnapshot());
    this.publish();
    return record;
  }

  installController(record, initial) {
    record.controller?.dispose();
    const { documentId } = record.identity;
    record.controller = createDocumentAnnotations({ documentId, model: record.model, initial, labels: this.labels,
      onChange: (records) => {
        // Initial decoration creation runs before this record is installed.
        if (this.documents.get(documentId) !== record) return;
        if (!this.suppressWrites) {
          record.localRevision += 1;
          for (const field of ['bookmarks', 'markers']) if (JSON.stringify(records[field]) !== JSON.stringify(record.lastSnapshot[field])) {
            record.kindRevisions[field] += 1;
          }
        }
        record.lastSnapshot = records;
        this.persistence.set(record.identity, records);
        if (!this.suppressWrites) this.workspaceService?.queueDocument(record);
        this.publish();
      } });
    record.lastSnapshot = record.controller.getSnapshot();
  }

  setWorkspace = (workspace, files) => setAnnotationWorkspace(this, workspace, files);
  getWorkspace = () => this.workspace;
  availableScopes = () => this.workspaceRoot ? ['workspace', 'file'] : ['file'];
  preferredScope = (documentId) => {
    if (!this.workspaceRoot) return 'file';
    const document = this.getDocument(documentId);
    return !document?.path || document.workspaceRoot === this.workspaceRoot ? 'workspace' : 'file';
  };

  forgetDocument(documentId) {
    const record = this.documents.get(documentId);
    if (!record) return;
    this.persistence.set(record.identity, record.controller.getSnapshot());
    this.documents.delete(documentId);
    record.disposeListener?.dispose(); record.controller.dispose();
    this.publish();
  }

  getDocument(documentId) {
    const record = this.documents.get(documentId);
    return record ? { ...record.identity, model: record.model, ...record.controller.getSnapshot() } : null;
  }

  setLabels(labels) {
    this.labels = labels;
    this.documents.forEach((record) => record.controller.setLabels(labels));
  }

  toggleBookmark(documentId, line) {
    const record = this.documents.get(documentId);
    if (!record?.controller.toggleBookmark(line)) return false;
    recordInitialAnnotationOperation(record, 'bookmarks', line,
      record.controller.getSnapshot().bookmarks.some((item) => item.line === line));
    return true;
  }
  setMarker(documentId, line, styleId) {

    const record = this.documents.get(documentId);
    if (!record?.controller.setMarker(line, styleId)) return false;
    recordInitialAnnotationOperation(record, 'markers', line,
      record.controller.getSnapshot().markers.find((item) => item.line === line).styleId);
    return true;
  }
  removeMarker(documentId, line) {
    const record = this.documents.get(documentId);
    if (!record || !Number.isInteger(line) || line < 1 || line > record.model.getLineCount()) return false;
    const removed = record.controller.removeMarker(line);
    if (recordInitialAnnotationOperation(record, 'markers', line, null) && !removed) {
      record.localRevision += 1;
      record.kindRevisions.markers += 1;
      this.workspaceService?.queueDocument(record);
    }
    return removed;
  }

  getItems({ documentId, scope = 'file', styleId, type = 'bookmark', order = 'panel' }) {
    const selected = this.getDocument(documentId);
    if (scope === 'file' && !selected) return [];
    const field = type === 'marker' ? 'markers' : 'bookmarks';
    const documents = scope === 'workspace' ? this.workspaceRoot ? this.workspaceDocuments(this.workspaceRoot) : [] : [selected];
    const items = documents.flatMap((document) => (document[field] ?? [])
      .filter((record) => !styleId || record.styleId === styleId)
      .map((record) => ({ ...record, scope, documentId: document.documentId ?? null, path: document.path,
        name: document.name, relativePath: document.relativePath ?? null,
        recordId: document.recordId ?? this.workspaceFiles.get(document.path)?.recordId ?? null,
        workspaceId: scope === 'workspace' ? this.workspace?.id ?? null : null,
        id: `${scope}|${document.path ?? `untitled:${document.documentId}`}|${record.line}${record.styleId ? `|${record.styleId}` : ''}` })));
    return items.sort((a, b) => {
      if (type === 'bookmark' && order !== 'navigation') {
        return a.path === b.path ? a.line - b.line : (a.path ?? '') < (b.path ?? '') ? -1 : 1;
      }
      return (a.relativePath ?? a.path ?? '').localeCompare(b.relativePath ?? b.path ?? '', undefined, { numeric: true })
        || a.line - b.line;
    });
  }

  workspaceDocuments(root) {
    const byPath = new Map();
    const paths = new Set([...Object.keys(this.persistence.state.workspaceBookmarks[root] ?? {}),
      ...Object.keys(this.persistence.state.workspaceMarkers[root] ?? {})]);
    for (const path of paths) byPath.set(path, { ...this.workspaceFiles.get(path), path, name: this.workspaceFiles.get(path)?.name ?? path.split(/[\\/]/).at(-1),
      ...this.persistence.get({ path, workspaceRoot: root }) });
    for (const record of this.documents.values()) if (record.identity.workspaceRoot === root && record.identity.path) {
      byPath.set(record.identity.path, this.getDocument(record.identity.documentId));
    }
    return [...byPath.values()];
  }

  captureBookmarkClearTarget({ documentId, scope = 'file' }) {
    const document = this.getDocument(documentId);
    const resolvedScope = scope === 'workspace' && this.workspaceRoot ? 'workspace' : 'file';
    if (resolvedScope === 'file' && !document) return null;
    return Object.freeze({ documentId, scope: resolvedScope, path: document?.path ?? null,
      workspace: this.workspace, workspaceId: this.workspace?.id ?? null,
      workspaceRoot: resolvedScope === 'workspace' ? this.workspaceRoot : document.workspaceRoot,
      count: this.getItems({ documentId, scope: resolvedScope }).length });
  }

  clearBookmarks(target) {
    if (!target || !target.count) return false;
    if (target.scope === 'workspace') {
      if (target.workspace !== this.workspace) throw { code: 'workspaceChanged' };
      this.persistence.clearWorkspaceBookmarks(target.workspaceRoot);
      this.suppressWrites += 1;
      for (const record of this.documents.values()) if (record.identity.workspaceRoot === target.workspaceRoot && record.identity.path) {
        record.localRevision += 1;
        record.kindRevisions.bookmarks += 1;
        record.initialClears.add('bookmarks');
        record.initializedKinds.add('bookmarks');
        record.controller.clearBookmarks();
      }
      this.suppressWrites -= 1;
    } else {
      const record = this.documents.get(target.documentId);
      // A save-as during the confirmation must not clear a different file.
      if (record && sameIdentity(record.identity, target)) {
        record.initialClears.add('bookmarks');
        record.controller.clearBookmarks();
      }
      else if (target.path) {
        const stored = this.persistence.get(target);
        this.persistence.set(target, { ...stored, bookmarks: [] });
      }
    }
    this.publish();
    if (target.scope === 'workspace' && this.workspaceService) return this.workspaceService.clearBookmarks(target);
    return true;
  }

  flushPersistence = (options) => this.workspaceService?.flush(options) ?? Promise.resolve();
  retryPersistence = () => this.workspaceService?.retry() ?? Promise.resolve();

  connect(session, { workspace, platform = session.platform } = {}) {
    this.disconnect?.();
    const previousFlush = session.flushBeforeAutomaticClose;
    const flush = () => this.flushPersistence({ beforeRelease: true });
    session.flushBeforeAutomaticClose = flush;
    if (workspace && platform?.readWorkspaceAnnotations && !this.workspaceService) {
      this.workspaceService = new AnnotationWorkspaceService(this, session, workspace, platform);
    }
    if (workspace) this.workspaceService?.synchronizeWorkspace();
    const synchronize = () => {
      for (const [id, entry] of session.entries) this.ensureDocument(id, entry.buffer, entry.metadata);
      for (const id of this.documents.keys()) if (!session.entries.has(id)) this.forgetDocument(id);
      this.workspaceService?.synchronizeDocuments();
    };
    const unsubscribe = session.subscribe(synchronize);
    const unsubscribeWorkspace = workspace?.subscribe(() => {
      if (this.workspaceService) this.workspaceService.synchronizeWorkspace();
      else this.setWorkspace(workspace.capture());
    });
    if (workspace && !this.workspaceService) this.setWorkspace(workspace.capture());
    const beforeRemove = session.subscribeBeforeRemove?.((id) => this.forgetDocument(id));
    synchronize();
    this.disconnect = () => {
      unsubscribe(); unsubscribeWorkspace?.(); beforeRemove?.();
      if (session.flushBeforeAutomaticClose === flush) session.flushBeforeAutomaticClose = previousFlush;
      this.disconnect = null;
    };
    return this.disconnect;
  }

  dispose() {
    this.disconnect?.();
    this.workspaceService?.dispose();
    for (const id of [...this.documents.keys()]) this.forgetDocument(id);
    this.listeners.clear();
  }
}
