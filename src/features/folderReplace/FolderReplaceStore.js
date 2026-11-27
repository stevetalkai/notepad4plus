import { folderSearchRequest } from '../folderSearch/folderSearchRequest.js';
import { acceptReplacePreviewInfo, acceptReplacePreviewUpdate,
  dirtyReplacePreviewDocuments, dirtyReplacePreviewError } from './folderReplacePreviewState.js';
import { acceptFolderReplaceValidation } from './folderReplaceValidation.js';
import { FolderReplaceExecution } from './FolderReplaceExecution.js';

export class FolderReplaceStore {
  constructor({ folderSearch, documentSession, platform = documentSession.platform, temporarilyHidden = false }) {
    this.folderSearch = folderSearch.store ?? folderSearch;
    Object.assign(this, { documentSession, platform });
    this.workspace = this.folderSearch.workspaceStore;
    this.root = this.workspace.capture(); this.listeners = new Set(); this.ticket = 0; this.disposed = false;
    this.execution = new FolderReplaceExecution(this);
    this.snapshot = { expanded: false, replacement: '', open: false, starting: false, running: false, cancelled: false,
      request: null, previewId: null, scope: null, update: null, validation: null, error: null, disabled: true, multi: false,
      temporarilyHidden: !!temporarilyHidden, executing: false, executionPhase: null, cancelRequested: false,
      executionResult: null, executionRequest: null, executionScope: null, executionError: null, executionRefreshErrors: [], executionTreeErrors: [] };
    this.reconcile();
  }
  getSnapshot = () => this.snapshot;
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  publish = patch => {
    if (this.disposed || Object.keys(patch).every(key => Object.is(this.snapshot[key], patch[key]))) return;
    this.snapshot = { ...this.snapshot, ...patch }; this.listeners.forEach(listener => listener());
  };
  connect = () => {
    if (this.connected || this.disposed) return;
    this.connected = true;
    this.unsubscribeSearch = this.folderSearch.subscribe(this.reconcile);
    this.unsubscribeWorkspace = this.workspace.subscribe(this.reconcile);
    this.unsubscribeDocuments = this.documentSession.subscribe(this.reconcile);
    this.reconcile();
  };
  usable = root => !this.disposed && !this.folderSearch.disposed && !this.folderSearch.getSnapshot().root?.detached && this.workspace.isCurrent(root)
    && !this.workspace.restoring && !this.documentSession.disposed && !this.documentSession.restoring;
  current = lease => !!lease && this.lease === lease && this.snapshot.open && this.usable(lease.root);
  reconcile = () => {
    if (this.disposed) return;
    const root = this.workspace.capture(), search = this.folderSearch.getSnapshot();
    this.execution.reconcile(root);
    const directoryId = search.scope?.directoryId ?? root?.rootId;
    if (this.pendingStart && this.pendingStart.request.search.directoryId !== directoryId
      || this.lease && this.lease.request.search.directoryId !== directoryId) this.closePreview();
    if (root !== this.root || !this.usable(root) && (this.lease || this.pendingStart)) {
      this.invalidate(); this.root = root;
      this.publish({ open: false, starting: false, running: false, cancelled: false,
        request: null, previewId: null, scope: null, update: null, validation: null, error: null });
    }
    if (this.snapshot.open && this.snapshot.update) {
      const dirty = dirtyReplacePreviewDocuments(this.documentSession, this.snapshot.update.files);
      if (dirty.length) this.rejectDirty(dirty);
    }
    this.publish({ multi: search.mode !== 'standard', disabled: !this.usable(root) || !!search.disabled });
  };
  setReplacement = replacement => { if (!this.execution.running) this.publish({ replacement: String(replacement), error: null }); };
  setExpanded = expanded => { if (this.execution.running) return; this.publish({ expanded: !!expanded }); if (!expanded) this.closePreview(); };
  setTemporarilyHidden = temporarilyHidden => this.publish({ temporarilyHidden: !!temporarilyHidden });
  cancelNative = lease => {
    if (!lease?.previewId || lease.cancelSent) return;
    lease.cancelSent = true;
    Promise.resolve().then(() => this.platform.cancelWorkspaceReplacePreview({ workspaceId: lease.root.id,
      previewId: lease.previewId })).catch(() => {});
  };
  invalidate = () => {
    this.ticket++; this.pendingStart = null;
    const lease = this.lease; this.lease = null;
    if (lease) { lease.acceptPages = false; this.cancelNative(lease); }
  };
  rejectDirty = dirty => {
    this.invalidate(); this.publish({ open: false, starting: false, running: false, cancelled: false,
      request: null, previewId: null, scope: null, update: null, validation: null, error: dirtyReplacePreviewError(dirty) });
  };
  start = async () => {
    this.reconcile(); if (this.execution.running || this.snapshot.disabled || this.snapshot.starting) return null;
    const search = this.folderSearch.getSnapshot(), root = this.workspace.capture();
    if (search.mode !== 'standard') {
      this.publish({ error: { localizationKey: 'app.search_multi_keyword_replace_disabled' } }); return null;
    }
    const directoryId = search.scope?.directoryId ?? root.rootId;
    const resolved = folderSearchRequest(search, root, directoryId, true);
    if (resolved.error) { this.publish({ error: resolved.error }); return null; }
    const request = Object.freeze({ search: resolved.request, replacement: this.snapshot.replacement });
    const lease = { root, request, acceptPages: true }, previous = this.snapshot;
    const ticket = ++this.ticket;
    this.pendingStart = lease;
    const valid = () => this.pendingStart === lease && ticket === this.ticket && this.usable(root);
    this.publish({ starting: true, error: null, executionResult: null, executionError: null, executionRefreshErrors: [], executionTreeErrors: [], ...(!previous.open ? { open: true, request, update: null, validation: null,
      scope: Object.freeze({ directoryId, name: search.scope?.name ?? root.name, path: search.scope?.path ?? root.path }),
      cancelled: false } : {}) });
    try {
      const value = await this.platform.startWorkspaceReplacePreview(request);
      if (value?.workspaceId === root.id && typeof value.previewId === 'string') lease.previewId = value.previewId;
      if (!valid()) { this.cancelNative(lease); return null; }
      const info = acceptReplacePreviewInfo(value, lease);
      if (!info) throw { code: 'workspaceReplaceUnavailable' };
      // A failed native validation retains the previous ready preview. Replace it only after success.
      const old = this.lease;
      if (old) { old.acceptPages = false; this.cancelNative(old); }
      this.lease = lease; this.pendingStart = null;
      this.publish({ open: true, starting: false, running: true, cancelled: false,
        request, previewId: lease.previewId, scope: info.scope, update: null, validation: null, error: null });
      return await this.readPages(lease);
    } catch (error) {
      if (this.current(lease)) this.fail(lease, error);
      else if (valid()) this.publish({ starting: false, error, ...(!previous.open ? {
        open: false, request: previous.request, scope: previous.scope, update: previous.update, validation: previous.validation,
      } : {}) });
      if (this.lease !== lease) this.cancelNative(lease);
      return null;
    } finally {
      if (this.pendingStart === lease) { this.pendingStart = null; this.publish({ starting: false }); }
    }
  };
  readPages = async lease => {
    while (this.current(lease) && lease.acceptPages) {
      let update;
      try {
        const value = await this.platform.readWorkspaceReplacePreview({ workspaceId: lease.root.id, previewId: lease.previewId });
        if (!this.current(lease) || !lease.acceptPages) return null;
        update = acceptReplacePreviewUpdate(value, lease, this.snapshot.update);
        if (!update) throw { code: 'workspaceReplaceUnavailable' };
        const dirty = dirtyReplacePreviewDocuments(this.documentSession, update.files);
        if (dirty.length) { this.rejectDirty(dirty); return null; }
        this.publish({ update, running: !update.finished || !update.cancelled && !update.error, cancelled: update.cancelled,
          ...(update.error ? { error: update.error } : {}) });
      } catch (error) { this.fail(lease, error); return null; }
      if (update.finished || update.error) {
        if (update.finished && !update.cancelled && !update.error) return await this.validate(lease, update);
        lease.acceptPages = false;
        if (update.error) this.cancelNative(lease);
        return update;
      }
    }
    return null;
  };
  validate = async (lease, update) => {
    try {
      const value = await this.platform.validateWorkspaceReplacePreview({ workspaceId: lease.root.id, previewId: lease.previewId });
      if (!this.current(lease) || !lease.acceptPages) return null;
      const validation = acceptFolderReplaceValidation(value, lease, update);
      if (!validation) throw { code: 'workspaceReplaceUnavailable' };
      const dirty = dirtyReplacePreviewDocuments(this.documentSession, update.files);
      if (dirty.length) { this.rejectDirty(dirty); return null; }
      lease.acceptPages = false;
      this.publish({ running: false, validation });
      return update;
    } catch (error) { this.fail(lease, error); return null; }
  };
  fail = (lease, error) => {
    if (!this.current(lease) || !lease.acceptPages) return;
    lease.acceptPages = false; this.cancelNative(lease);
    this.publish({ running: false, validation: null, error });
  };
  cancel = () => {
    if (this.execution.running) { this.execution.cancel(); return; }
    this.ticket++; this.pendingStart = null;
    if (this.lease) { this.lease.acceptPages = false; this.cancelNative(this.lease); }
    this.publish({ starting: false, running: false, validation: null, cancelled: true });
  };
  closePreview = () => {
    if (this.execution.running) { this.execution.cancel(); return; }
    this.invalidate(); this.publish({ open: false, starting: false, running: false, cancelled: false,
      request: null, previewId: null, scope: null, update: null, validation: null });
  };
  dispose = () => {
    if (this.disposed) return;
    this.execution.cancel();
    this.invalidate(); this.snapshot = { ...this.snapshot, open: false, starting: false, running: false,
      request: null, previewId: null, scope: null, update: null, validation: null }; this.disposed = true;
    this.unsubscribeSearch?.(); this.unsubscribeWorkspace?.(); this.unsubscribeDocuments?.(); this.listeners.clear();
  };
  confirm = () => this.execution.confirm();
  cancelExecution = () => this.execution.cancel();
}
