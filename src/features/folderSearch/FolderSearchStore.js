import { DEFAULT_EXCLUDED_DIRECTORIES, FOLDER_SEARCH_MODES, folderSearchRequest, isFolderSearchGlobValid } from './folderSearchRequest.js';
import { acceptFolderSearchUpdate } from './folderSearchUpdate.js';
import { isMultiKeywordMode } from '../search/multiKeywordSearch.js';
import { FolderSearchHighlights } from './FolderSearchHighlights.js';

const expandedKey = 'notepad.folderSearch.expanded';
const readExpanded = () => { try { return globalThis.localStorage?.getItem(expandedKey) === 'true'; } catch { return false; } };

export class FolderSearchStore {
  constructor({ workspaceStore, documentSession, platform, openResult }) {
    Object.assign(this, { workspaceStore, documentSession, platform, openResult });
    this.highlights = new FolderSearchHighlights();
    this.listeners = new Set(); this.generation = 0; this.navigationGeneration = 0; this.startTicket = 0;
    this.root = workspaceStore.capture(); this.disposed = false;
    this.snapshot = { expanded: readExpanded(), filtersExpanded: true, focusRequest: 0,
      query: '', matchCase: false, wholeWord: false, isRegex: false, mode: 'standard', scope: null,
      selectedExtensions: [], globPattern: '', fileNameKeywords: '', includeHiddenFiles: false,
      excludedDirectoryNames: [...DEFAULT_EXCLUDED_DIRECTORIES].sort().join('; '), extensions: [],
      root: this.root, disabled: true, globValid: true, resultsVisible: false, temporarilyHidden: false,
      resultsFocused: false, request: null, resultScope: null, update: null, running: false,
      cancelled: false, canResume: false, starting: false, selectedId: null, navigating: false, error: null,
    };
    this.reconcile();
  }
  getSnapshot = () => this.snapshot;
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  publish = patch => {
    if (this.disposed || Object.keys(patch).every(key => Object.is(this.snapshot[key], patch[key]))) return;
    this.snapshot = { ...this.snapshot, ...patch }; this.highlights.reconcile(); this.listeners.forEach(listener => listener());
  };

  connect = () => {
    if (this.connected || this.disposed) return;
    this.connected = true;
    this.unsubscribeWorkspace = this.workspaceStore.subscribe(this.reconcile);
    this.unsubscribeDocuments = this.documentSession?.subscribe(this.reconcile);
    if (this.platform.onWorkspaceSearchProgress) {
      Promise.resolve().then(() => this.platform.onWorkspaceSearchProgress(this.receiveProgress)).then(release => {
        if (this.disposed) release?.(); else this.releaseProgress = release;
      }).catch(error => { if (!this.disposed) this.publish({ error }); });
    }
    this.reconcile();
  };
  usable = root => !!root && (root === this.detached || this.workspaceStore.isCurrent(root)) && !this.documentSession?.disposed && !this.documentSession?.restoring;
  current = lease => !!lease && !this.disposed && lease === this.lease && lease.generation === this.generation
    && this.usable(lease.root);
  reconcile = () => {
    if (this.disposed) return;
    this.highlights.reconcile();
    const root = this.detached ?? this.workspaceStore.capture();
    if (this.root !== root) {
      this.invalidate(); this.root = root;
      // main resetWorkspaceState preserves query, case/word/regex and exclusion preferences.
      this.publish({ root, scope: null, selectedExtensions: [], globPattern: '', fileNameKeywords: '', mode: 'standard',
        globValid: true, resultsVisible: false, resultsFocused: false, request: null, resultScope: null,
        update: null, selectedId: null, running: false, starting: false, cancelled: false, canResume: false, error: null });
    }
    if (this.pendingStart && !this.usable(this.pendingStart.root)) {
      this.startTicket++; this.pendingStart = null;
      this.publish({ starting: false });
    }
    if (this.lease && !this.current(this.lease)) {
      this.invalidate();
      this.publish({ resultsVisible: false, resultsFocused: false, running: false, starting: false, canResume: false,
        cancelled: true, navigating: false });
    }
    const scope = this.snapshot.scope;
    if (scope) {
      const node = this.workspaceStore.getNode(scope.directoryId);
      if (!node?.isDirectory || node.path !== scope.path) { this.cancel(); this.publish({ scope: null }); }
    }
    const extensions = this.detached ? [] : this.workspaceStore.getSnapshot().index?.extensions ?? [];
    this.publish({ root, disabled: !this.usable(root),
      extensions: extensions.length === this.snapshot.extensions.length
        && extensions.every((item, index) => item === this.snapshot.extensions[index]) ? this.snapshot.extensions : [...extensions] });
  };

  invalidate = () => {
    this.highlights.clear();
    this.generation++; this.navigationGeneration++; this.startTicket++; this.pendingStart = null;
    const lease = this.lease; this.lease = null;
    if (lease) { lease.acceptProgress = false; this.cancelNative(lease); }
  };
  cancelNative = lease => {
    if (!lease.searchId || lease.cancelSent) return;
    lease.cancelSent = true;
    Promise.resolve().then(() => this.platform.cancelWorkspaceSearch({ workspaceId: lease.root.id,
      searchId: lease.searchId })).catch(() => {});
  };
  setExpanded = expanded => {
    this.publish({ expanded: !!expanded });
    try { globalThis.localStorage?.setItem(expandedKey, String(!!expanded)); } catch { /* Search remains available. */ }
    if (!expanded) this.closeResults();
  };
  requestFocus = () => {
    this.reconcile(); if (this.snapshot.disabled) return false;
    this.setExpanded(true); this.publish({ focusRequest: this.snapshot.focusRequest + 1 }); return true;
  };
  chooseFolder = async () => {
    const ticket = this.pickTicket = (this.pickTicket ?? 0) + 1;
    try {
      const root = await this.platform.pickSearchFolder();
      if (!root || this.disposed || ticket !== this.pickTicket) return false;
      this.detached = Object.freeze({ ...root, detached: true });
      return this.requestFocus();
    } catch (error) { if (!this.disposed && ticket === this.pickTicket) this.publish({ error }); return false; }
  };
  searchInFolder = directoryId => {
    this.pickTicket = (this.pickTicket ?? 0) + 1; this.detached = null;
    this.reconcile();
    const root = this.workspaceStore.capture(), node = this.workspaceStore.getNode(directoryId);
    if (!this.usable(root) || !node?.isDirectory) return false;
    this.cancel(); this.publish({ scope: directoryId === root.rootId ? null
      : Object.freeze({ directoryId, name: node.name, path: node.path }), error: null });
    return this.requestFocus();
  };
  entireWorkspace = () => { this.pickTicket = (this.pickTicket ?? 0) + 1; this.detached = null; this.reconcile(); this.cancel(); this.publish({ scope: null, error: null }); return this.requestFocus(); };
  setFiltersExpanded = filtersExpanded => this.publish({ filtersExpanded: !!filtersExpanded });
  setQuery = query => this.publish({ query: String(query), error: null });
  setMatchCase = matchCase => this.publish({ matchCase: !!matchCase, error: null });
  setWholeWord = wholeWord => { if (!isMultiKeywordMode(this.snapshot.mode)) this.publish({ wholeWord: !!wholeWord, error: null }); };
  setRegex = isRegex => { if (!isMultiKeywordMode(this.snapshot.mode)) this.publish({ isRegex: !!isRegex, error: null }); };
  selectMode = mode => {
    if (!FOLDER_SEARCH_MODES.includes(mode)) return;

    this.publish({ mode, error: null, ...(isMultiKeywordMode(mode) ? { wholeWord: false, isRegex: false } : {}) });
  };
  toggleExtension = extension => {
    if (!this.snapshot.extensions.includes(extension)) return;
    const next = new Set(this.snapshot.selectedExtensions);
    if (next.has(extension)) next.delete(extension); else next.add(extension);
    this.publish({ selectedExtensions: [...next], error: null });
  };
  selectAllExtensions = () => this.publish({ selectedExtensions: [], error: null });
  setGlobPattern = globPattern => this.publish({ globPattern, globValid: isFolderSearchGlobValid(globPattern), error: null });
  setFileNameKeywords = fileNameKeywords => this.publish({ fileNameKeywords, error: null });
  setIncludeHiddenFiles = includeHiddenFiles => this.publish({ includeHiddenFiles: !!includeHiddenFiles, error: null });
  setExcludedDirectoryNames = excludedDirectoryNames => this.publish({ excludedDirectoryNames, error: null });
  setTemporarilyHidden = temporarilyHidden => this.publish({ temporarilyHidden: !!temporarilyHidden,
    ...(temporarilyHidden ? { resultsFocused: false } : {}) });
  setResultsFocused = resultsFocused => this.publish({ resultsFocused: !!resultsFocused });
  isResultsFocused = () => this.snapshot.resultsVisible && !this.snapshot.temporarilyHidden && this.snapshot.resultsFocused;
  getPanelPosition = () => this.panelPosition ?? { x: 0, y: 0 };
  setPanelPosition = position => { this.panelPosition = { ...position }; };
  start = async () => {
    this.reconcile(); if (this.snapshot.disabled || this.snapshot.starting) return null;
    const root = this.root, directoryId = this.snapshot.scope?.directoryId ?? root.rootId;
    const resolved = folderSearchRequest(this.snapshot, root, directoryId);
    if (resolved.error) { this.publish({ error: resolved.error }); return null; }
    const lease = { root, request: resolved.request, acceptProgress: true };
    const ticket = ++this.startTicket;
    this.pendingStart = lease;
    const valid = () => !this.disposed && this.pendingStart === lease && ticket === this.startTicket && this.usable(root);
    this.publish({ starting: true, error: null });
    try {
      const value = await this.platform.startWorkspaceSearch(lease.request);
      if (value?.workspaceId === root.id && typeof value.searchId === 'string') lease.searchId = value.searchId;
      if (!valid()) { this.cancelNative(lease); return null; }
      if (!lease.searchId || value.scope?.directoryId !== directoryId || typeof value.scope.path !== 'string') {
        throw { code: 'workspaceSearchUnavailable' };
      }
      // Native validates ICU regex before replacing its old session. Keep the old UI until that succeeds.
      this.invalidate(); lease.generation = this.generation; this.lease = lease;
      this.publish({ starting: false, request: lease.request, resultScope: Object.freeze({ ...value.scope }),
        update: null, selectedId: null, running: true, cancelled: false, canResume: false,
        resultsVisible: true, error: null, navigating: false });
      return await this.readPage(lease);
    } catch (error) {
      if (this.lease === lease) this.fail(lease, error);
      else if (valid()) this.publish({ error });
      if (lease.searchId && this.lease !== lease) this.cancelNative(lease);
      return null;
    } finally { if (this.pendingStart === lease) { this.pendingStart = null; this.publish({ starting: false }); } }
  };
  fail = (lease, error) => {
    if (!this.current(lease) || !lease.acceptProgress) return;
    lease.acceptProgress = false; this.cancelNative(lease);
    this.publish({ error, running: false, canResume: false });
  };
  readPage = async lease => {
    if (!this.current(lease) || !lease.acceptProgress || lease.reading) return null;
    lease.reading = true;
    this.publish({ running: true, canResume: false, error: null });
    try {
      const value = await this.platform.readWorkspaceSearchPage({ workspaceId: lease.root.id, searchId: lease.searchId });
      if (!this.current(lease) || !lease.acceptProgress) return null;
      const update = acceptFolderSearchUpdate(value, lease, this.snapshot.update);
      if (!update) throw { code: 'workspaceSearchUnavailable' };
      this.publish({ update, running: false, canResume: !update.finished && !update.result.error,
        ...(update.result.error ? { error: update.result.error } : {}) });
      return update;
    } catch (error) { this.fail(lease, error); return null; }
    finally { lease.reading = false; }
  };
  resume = () => this.snapshot.canResume && !this.snapshot.running ? this.readPage(this.lease) : Promise.resolve(null);
  receiveProgress = event => {
    const lease = this.lease;
    if (!this.current(lease) || !lease.acceptProgress || event?.workspaceId !== lease.root.id || event.searchId !== lease.searchId) return;
    const update = acceptFolderSearchUpdate(event.update, lease, this.snapshot.update);
    if (update) this.publish({ update, ...(update.result.error ? { error: update.result.error } : {}) });
  };
  cancel = () => {
    this.highlights.clear();
    const lease = this.lease;
    this.navigationGeneration++; this.startTicket++; this.pendingStart = null;
    if (lease) { lease.acceptProgress = false; this.cancelNative(lease); }
    this.publish({ running: false, starting: false, cancelled: this.snapshot.running || this.snapshot.update?.finished === false
      || this.snapshot.cancelled, canResume: false, navigating: false });
  };
  closeResults = () => {
    this.invalidate(); this.publish({ resultsVisible: false, resultsFocused: false, running: false, starting: false, canResume: false,
      cancelled: this.snapshot.running || this.snapshot.update?.finished === false || this.snapshot.cancelled, navigating: false });
  };
  cancelNavigation = () => { this.highlights.clear(); this.navigationGeneration++; this.publish({ navigating: false }); };
  revealHighlights = (editor, model, selection, request) => {
    const lease = this.lease, ticket = this.navigationGeneration;
    const isCurrent = () => this.current(lease) && this.snapshot.request === request && this.snapshot.resultsVisible
      && ticket === this.navigationGeneration
      && this.documentSession.getBuffer(this.documentSession.activeId) === model && editor.getModel() === model;
    return this.highlights.apply({ editor, model, selection, request, isCurrent });
  };
  selectResult = async (group, match) => {
    const lease = this.lease;
    const currentGroup = this.snapshot.update?.fileGroups.find(item => item.id === group?.id);
    const currentMatch = currentGroup?.matches.find(item => item.id === match?.id);
    if (!this.current(lease) || !this.snapshot.resultsVisible || this.snapshot.temporarilyHidden
      || !currentMatch) return null;
    const ticket = ++this.navigationGeneration;
    const isCurrent = () => this.current(lease) && ticket === this.navigationGeneration
      && this.snapshot.resultsVisible && !this.snapshot.temporarilyHidden;
    this.publish({ navigating: true, error: null });
    try {
      if (!this.openResult) throw { code: 'workspaceSearchUnavailable' };
      const result = await this.openResult({ workspaceId: lease.root.id, searchId: lease.searchId,
        group: currentGroup, match: currentMatch, request: lease.request, root: lease.root, isCurrent });
      if (!isCurrent()) return null;
      if (result) this.publish({ selectedId: currentMatch.id });
      return result;
    } catch (error) { if (isCurrent()) this.publish({ error }); return null; }
    finally { if (isCurrent()) this.publish({ navigating: false }); }
  };
  dispose = () => {
    if (this.disposed) return;
    this.invalidate(); this.disposed = true; this.unsubscribeWorkspace?.(); this.unsubscribeDocuments?.();
    this.highlights.dispose();
    this.releaseProgress?.(); this.listeners.clear();
  };
}
