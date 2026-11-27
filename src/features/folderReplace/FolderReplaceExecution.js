import { captureWorkspaceReplaceDocuments, requireWorkspaceReplaceDocuments, reloadWorkspaceReplaceDocuments } from '../documents/workspaceReplaceDocuments.js';
import { acceptFolderReplaceExecution, folderReplaceExecutionUnavailable } from './folderReplaceExecutionState.js';
import { acceptFolderReplaceValidation } from './folderReplaceValidation.js';

export class FolderReplaceExecution {
  constructor(store) { this.store = store; }
  get running() { return !!this.lease; }
  current = lease => this.lease === lease && !lease.cancelRequested && !this.store.disposed
    && this.store.usable(lease.root);
  requireCurrent = lease => { if (!this.current(lease)) throw { code: 'workspaceSearchCancelled', detail: '' }; };
  publish = patch => this.store.publish(patch);
  cancel = () => {
    const lease = this.lease;
    if (!lease || lease.cancelRequested) return;
    lease.cancelRequested = true;
    this.publish({ cancelRequested: true });
    // A preview and its execution share the native cancellation flag. Keep the real
    // execution promise alive; cancellation cannot erase files already committed.
    this.store.cancelNative(lease);
  };
  reconcile = root => {
    const lease = this.lease;
    const directoryId = this.store.folderSearch.getSnapshot().scope?.directoryId ?? root?.rootId;
    if (lease && (!this.store.usable(root) || root !== lease.root || directoryId !== lease.request.search.directoryId)) this.cancel();
    if (lease?.captured && ['validating', 'writing'].includes(this.store.getSnapshot().executionPhase)) {
      try { requireWorkspaceReplaceDocuments(this.store.documentSession, lease.captured, lease.update.files); }
      catch (error) { lease.documentError = error; this.cancel(); }
    }
  };
  confirm = () => {
    const store = this.store, state = store.getSnapshot(), preview = store.lease;
    if (this.lease) return this.lease.promise;
    if (!store.current(preview) || state.temporarilyHidden || state.starting || state.running || state.cancelled
      || state.error || state.update?.error || !state.update?.finished || !state.validation) return Promise.resolve(null);
    const lease = { root: preview.root, previewId: preview.previewId, request: preview.request,
      update: state.update, validation: state.validation, cancelRequested: false };
    this.lease = lease;
    store.ticket++; store.pendingStart = null; store.lease = null;
    this.publish({ open: false, executing: true, executionPhase: 'preparing', cancelRequested: false,
      executionResult: null, executionError: null, executionRefreshErrors: [], executionTreeErrors: [], validation: null,
      executionRequest: lease.request, executionScope: state.scope });
    lease.promise = this.run(lease);
    return lease.promise;
  };
  run = async lease => {
    const store = this.store, session = store.documentSession;
    let invoked = false, result = null, refreshErrors = [], treeErrors = [];
    try {
      result = await session.runWorkspaceReplace(async () => {
        this.requireCurrent(lease);
        const captured = captureWorkspaceReplaceDocuments(session, lease.update.files);
        lease.captured = captured;
        requireWorkspaceReplaceDocuments(session, captured, lease.update.files);
        this.publish({ executionPhase: 'validating' });
        const validation = await store.platform.validateWorkspaceReplacePreview({ workspaceId: lease.root.id, previewId: lease.previewId });
        this.requireCurrent(lease);
        if (!acceptFolderReplaceValidation(validation, lease, lease.update)) throw { code: 'workspaceReplaceUnavailable', detail: '' };
        requireWorkspaceReplaceDocuments(session, captured, lease.update.files);
        this.publish({ executionPhase: 'writing' });
        invoked = true;
        const value = await store.platform.executeWorkspaceReplace({ workspaceId: lease.root.id, previewId: lease.previewId });
        // Never apply a preview-current guard here: root/close/cancel can happen after a
        // physical commit, and the result still needs reporting and safe document reload.
        const accepted = acceptFolderReplaceExecution(value, lease);
        if (!accepted) throw folderReplaceExecutionUnavailable();
        this.publish({ executionPhase: 'refreshing', executionResult: accepted });
        const refreshed = await reloadWorkspaceReplaceDocuments(session, captured, accepted);
        refreshErrors = [...refreshed.errors, ...refreshed.skipped.filter(id => captured.has(id) && session.entries.has(id))
          .map(id => ({ id, error: { code: 'documentChanged' } }))];
        return accepted;
      });
      this.publish({ executionResult: result, executionError: null });
      return result;
    } catch (error) {
      if (invoked) this.cancel();
      this.publish({ executionError: invoked ? folderReplaceExecutionUnavailable() : lease.documentError ?? error });
      return null;
    } finally {
      try {
        if (invoked && store.workspace.isCurrent(lease.root)) {
          // Native cancels its old search and invalidates changed tree IDs. The frontend
          // must not show those retained rows or reuse the old directory entries either.
          store.folderSearch.closeResults();
          store.folderSearch.publish({ request: null, resultScope: null, update: null, selectedId: null, error: null });
          if (!result || result.failedFiles.some(file => file.uncertain)) await store.workspace.loadDirectory(lease.root.rootId);
          if (store.workspace.isCurrent(lease.root)) {
            const ids = result?.refreshDirectoryIds?.length ? result.refreshDirectoryIds : [lease.root.rootId];
            const responses = await Promise.allSettled([...ids.map(id => store.workspace.loadDirectory(id)), store.workspace.refreshIndex()]);
            treeErrors.push(...responses.filter(response => response.status === 'rejected').map(response => response.reason));
          }
        }
      } catch (error) { treeErrors.push(error); }
      finally {
        if (this.lease === lease) this.lease = null;
        this.publish({ executing: false, executionPhase: null, executionRefreshErrors: refreshErrors, executionTreeErrors: treeErrors,
          request: null, previewId: null, scope: null, update: null, validation: null });
      }
    }
  };
}
