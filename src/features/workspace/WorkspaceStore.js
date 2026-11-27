import { emptyDirectory, reconcileWorkspaceTree, refreshDirectoryIds, WORKSPACE_PAGE_SIZE } from './workspaceTreeState.js';
import { WorkspaceRecords } from './WorkspaceRecords.js';
import { cancelWorkspaceRestore, initializeWorkspace, releaseWorkspaceRoot } from './workspaceInitialization.js';
import { WorkspaceIndexService } from './WorkspaceIndexService.js';
import { WorkspaceLocationService } from './WorkspaceLocationService.js';
import { applyWorkspaceRenameTree } from './workspaceRenameTree.js';

// Directory browsing from main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0:
// WorkspaceManager treeRevision and WorkspaceTreeLoader's 200-item pages.
// This store never reads document contents or changes DocumentSession.
export class WorkspaceStore {
  constructor({ platform }) {
    this.platform = platform;
    this.root = null;
    this.rootError = null;
    this.picking = false;
    this.closing = false;
    this.refreshing = false;
    this.openingSaved = false;
    this.initialized = false;
    this.restoring = false;
    this.restored = false;
    this.restoredRootId = null;
    this.restoreWarning = null;
    this.intentGeneration = 0;
    this.directories = {};
    this.expanded = new Set();
    this.nodes = new Map();
    this.parents = new Map();
    this.generation = 0;
    this.treeGeneration = 0;
    this.pickGeneration = 0;
    this.requests = new Map();
    this.listeners = new Set();
    this.disposed = false;
    this.recordState = new WorkspaceRecords(platform, () => this.publish(), () => this.disposed);
    this.indexState = new WorkspaceIndexService(this);
    this.locationState = new WorkspaceLocationService(this);
    this.snapshot = this.makeSnapshot();
  }

  makeSnapshot() {
    return { root: this.root, rootError: this.rootError, picking: this.picking,
      closing: this.closing, refreshing: this.refreshing,
      openingSaved: this.openingSaved, initialized: this.initialized, restoring: this.restoring,
      restored: this.restored, restoredRootId: this.restoredRootId, restoreWarning: this.restoreWarning,
      directories: this.directories, expanded: this.expanded, ...this.recordState.getSnapshot(),
      ...this.indexState.getSnapshot(), revealRequest: this.locationState.revealRequest };
  }

  publish() {
    if (this.disposed) return;
    this.snapshot = this.makeSnapshot();
    this.listeners.forEach((listener) => listener());
  }

  subscribe = (listener) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  getSnapshot = () => this.snapshot;
  capture = () => this.root;
  isCurrent = (root) => !!root && !this.disposed && !this.closing
    && root === this.root && root.generation === this.generation;
  getNode = (id) => this.disposed ? null : this.nodes.get(id) ?? null;
  applyRename = (root, result) => applyWorkspaceRenameTree(this, root, result);
  initialize = () => initializeWorkspace(this);
  loadRecords = () => this.recordState.load();
  readIndex = () => this.indexState.read();
  refreshIndex = () => this.indexState.read(true);
  search = (request) => this.indexState.search(request);
  revealDocument = (id, options) => this.locationState.reveal(id, options);
  clearRecent = () => this.recordState.clearRecent();
  toggleFavorite = () => this.root && !this.disposed && !this.closing
    ? this.recordState.toggleFavorite(this.root.id) : Promise.reject({ code: 'workspaceUnavailable' });

  beginManual() {
    this.intentGeneration += 1;
    this.restoring = false;
    return cancelWorkspaceRestore(this.platform);
  }

  async acceptRoot(value) {
    this.replaceRoot(value);
    const root = this.root;
    this.readIndex().catch(() => {});
    // Selection has succeeded. A subsequent list failure is local and retryable.
    await this.loadDirectory(root.rootId).catch(() => null);
    if (!this.isCurrent(root)) return null;
    this.recordState.refresh().catch(() => {});
    return root;
  }

  reconcile() {
    const state = reconcileWorkspaceTree(this.root, this.directories, this.expanded);
    Object.assign(this, state);
    for (const id of this.requests.keys()) if (!this.nodes.get(id)?.isDirectory) this.requests.delete(id);
  }

  replaceRoot(value) {
    this.generation += 1;
    this.treeGeneration += 1;
    this.requests.clear();
    this.refreshRequest = null;
    this.refreshing = false;
    this.root = value ? Object.freeze({ ...value, generation: this.generation }) : null;
    this.indexState.setRoot(this.root);
    this.locationState.reset();
    this.directories = value ? { [value.rootId]: emptyDirectory(value.rootId) } : {};
    this.expanded = new Set(value ? [value.rootId] : []);
    this.reconcile();
    this.publish();
  }

  pick = () => {
    if (this.disposed) return Promise.resolve(null);
    if (this.pickRequest) return this.pickRequest.promise;
    const cancelled = this.beginManual();
    if (this.closeRequest) {
      const closing = this.closeRequest.promise, intent = this.intentGeneration;
      this.publish();
      return cancelled.then(() => closing).then(() => this.disposed || this.intentGeneration !== intent ? null : this.pick());
    }
    const request = { generation: ++this.pickGeneration };
    this.pickRequest = request;
    this.savedRequest = null;
    this.openingSaved = false;
    this.picking = true;
    this.rootError = null;
    request.promise = cancelled.then(() => this.disposed || request.generation !== this.pickGeneration
      ? null : this.platform.pickWorkspace()).then(async (value) => {
      if (this.disposed || request.generation !== this.pickGeneration) {
        if (value) await releaseWorkspaceRoot(this, value);
        return null;
      }
      if (!value) return null;
      request.accepted = true;
      return this.acceptRoot(value);
    }).catch((error) => {
      if (this.disposed || request.generation !== this.pickGeneration) return null;
      if (!request.accepted) { this.rootError = error; this.publish(); }
      throw error;
    }).finally(() => {
      if (this.pickRequest !== request) return;
      this.pickRequest = null;
      this.picking = false;
      this.publish();
    });
    this.publish();
    return request.promise;
  };

  openSaved = (recordId) => this.openRegistered(recordId, () => {
    if (!this.platform.openSavedWorkspace) throw { code: 'desktopRequired' };
    return this.platform.openSavedWorkspace(recordId);
  });

  // A folder the system passed as the only item of an open request (R15).
  openExternal = (externalId) => this.openRegistered(`external:${externalId}`, () => {
    if (!this.platform.openExternalWorkspace) throw { code: 'desktopRequired' };
    return this.platform.openExternalWorkspace(externalId);
  });

  openRegistered(recordId, open) {
    if (this.disposed) return Promise.resolve(null);
    if (this.savedRequest?.recordId === recordId) return this.savedRequest.promise;
    const cancelled = this.beginManual();
    if (this.closeRequest) {
      const closing = this.closeRequest.promise, intent = this.intentGeneration;
      this.publish();
      return cancelled.then(() => closing).then(() => this.disposed || this.intentGeneration !== intent ? null : this.openRegistered(recordId, open));
    }
    const request = { recordId, generation: ++this.pickGeneration };
    this.savedRequest = request;
    this.pickRequest = null;
    this.picking = false;
    this.openingSaved = true;
    this.rootError = null;
    request.promise = cancelled.then(() => {
      if (this.disposed || request.generation !== this.pickGeneration) return null;
      return open();
    }).then(async (value) => {
      if (this.disposed || request.generation !== this.pickGeneration) {
        if (value) await releaseWorkspaceRoot(this, value);
        return null;
      }
      request.accepted = true;
      return this.acceptRoot(value);
    }).catch((error) => {
      if (this.disposed || request.generation !== this.pickGeneration) return null;
      if (!request.accepted) { this.rootError = error; this.publish(); }
      throw error;
    }).finally(() => {
      if (this.savedRequest !== request) return;
      this.savedRequest = null;
      this.openingSaved = false;
      this.publish();
    });
    this.publish();
    return request.promise;
  }

  close = () => {
    if (this.disposed) return Promise.resolve(false);
    if (this.closeRequest) return this.closeRequest.promise;
    const cancelled = this.beginManual();
    // Closing also cancels an in-flight picker, even if no root was selected yet.
    this.pickGeneration += 1;
    this.pickRequest = null;
    this.picking = false;
    this.savedRequest = null;
    this.openingSaved = false;
    const root = this.root;
    const request = {};
    this.closeRequest = request;
    this.closing = true;
    this.rootError = null;
    request.promise = cancelled.then(() => {
      // Legacy browser fixtures have no startup restore or last-folder record.
      if (root || this.platform.cancelWorkspaceRestore) return this.platform.closeWorkspace(root?.id ?? null);
    }).then(() => {
      if (this.disposed || this.root !== root) return false;
      this.replaceRoot(null);
      this.recordState.refresh().catch(() => {});
      return !!root;
    }).catch((error) => {
      if (this.disposed || this.root !== root) return false;
      this.rootError = error;
      this.publish();
      throw error;
    }).finally(() => {
      if (this.closeRequest !== request) return;
      this.closeRequest = null;
      this.closing = false;
      this.publish();
    });
    this.publish();
    return request.promise;
  };

  loadDirectory(id, visibleCount = this.directories[id]?.requestedCount ?? WORKSPACE_PAGE_SIZE) {
    if (!this.root || this.disposed || this.closing) return Promise.reject({ code: 'workspaceUnavailable' });
    if (!this.nodes.get(id)?.isDirectory) return Promise.reject({ code: 'workspaceNodeUnavailable' });
    const pending = this.requests.get(id);
    if (pending) return pending.promise;
    const request = { root: this.root, treeGeneration: this.treeGeneration };
    this.requests.set(id, request);
    const current = () => !this.disposed && this.root === request.root
      && this.treeGeneration === request.treeGeneration && this.requests.get(id) === request
      && this.nodes.get(id)?.isDirectory;
    const previous = this.directories[id] ?? emptyDirectory(id);
    this.directories = { ...this.directories, [id]: { ...previous, requestedCount: visibleCount, loading: true, error: null } };
    request.promise = Promise.resolve().then(() => this.platform.listWorkspaceDirectory({
      workspaceId: request.root.id, directoryId: id, visibleCount,
    })).then((result) => {
      if (!current()) return null;
      if (result.directoryId !== id) throw { code: 'workspaceNodeUnavailable' };
      const entries = result.entries.map((entry) => Object.freeze({ ...entry }));
      this.directories = { ...this.directories, [id]: { id, entries,
        visibleCount: result.visibleCount, requestedCount: visibleCount,
        total: result.total, hasMore: result.hasMore, loaded: true, loading: false, error: null } };
      this.reconcile();
      this.publish();
      return this.directories[id];
    }).catch((error) => {
      if (!current()) return null;
      this.directories = { ...this.directories, [id]: { ...this.directories[id], loading: false, error } };
      this.publish();
      throw error;
    }).finally(() => { if (this.requests.get(id) === request) this.requests.delete(id); });
    this.publish();
    return request.promise;
  }

  toggleDirectory = (id) => {
    if (!this.root || this.disposed || this.closing) return Promise.reject({ code: 'workspaceUnavailable' });
    if (!this.nodes.get(id)?.isDirectory) return Promise.reject({ code: 'workspaceNodeUnavailable' });
    const expanded = new Set(this.expanded);
    if (expanded.has(id)) { expanded.delete(id); this.expanded = expanded; this.publish(); return Promise.resolve(false); }
    expanded.add(id);
    this.expanded = expanded;
    this.publish();
    return this.directories[id]?.loaded ? Promise.resolve(true) : this.loadDirectory(id).then(() => this.expanded.has(id));
  };

  loadMore = (id) => {
    const directory = this.directories[id];
    if (this.requests.has(id)) return this.requests.get(id).promise;
    if (!directory?.hasMore) return Promise.resolve(directory ?? null);
    return this.loadDirectory(id, directory.requestedCount + WORKSPACE_PAGE_SIZE);
  };

  retry = (id) => this.loadDirectory(id);

  refresh = () => {
    if (!this.root || this.disposed || this.closing) return Promise.reject({ code: 'workspaceUnavailable' });
    if (this.refreshRequest) return this.refreshRequest.promise;
    const request = { root: this.root, treeGeneration: ++this.treeGeneration };
    this.refreshRequest = request;
    this.requests.clear();
    this.directories = Object.fromEntries(Object.entries(this.directories).map(([id, directory]) => [id, { ...directory, loading: false }]));
    this.refreshing = true;
    const ids = refreshDirectoryIds(this.root, this.parents, this.expanded, this.directories);
    const current = () => !this.disposed && this.root === request.root && this.treeGeneration === request.treeGeneration;
    const reload = async (id) => {
      await this.loadDirectory(id);
      if (!current()) return;
      const children = this.directories[id]?.entries.filter((node) => node.isDirectory && ids.has(node.id)) ?? [];
      const results = await Promise.allSettled(children.map((node) => reload(node.id)));
      const failure = results.find((result) => result.status === 'rejected');
      if (failure) throw failure.reason;
    };
    request.promise = Promise.resolve().then(() => reload(request.root.rootId)).then(() => current() ? this.snapshot : null)
      .catch((error) => { if (current()) throw error; return null; }).finally(() => {
        if (this.refreshRequest !== request) return;
        this.refreshRequest = null;
        this.refreshing = false;
        this.publish();
      });
    this.publish();
    return request.promise;
  };

  dispose = () => {
    if (this.disposed) return;
    const root = this.root;
    this.disposed = true;
    this.intentGeneration += 1;
    this.generation += 1;
    this.treeGeneration += 1;
    this.pickGeneration += 1;
    this.requests.clear();
    this.indexState.dispose();
    this.locationState.reset();
    this.listeners.clear();
    cancelWorkspaceRestore(this.platform).catch(() => {}).then(() => releaseWorkspaceRoot(this, root, true)).catch(() => {});
  };
}
