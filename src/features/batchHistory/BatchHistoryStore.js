import { acceptBatchHistory, acceptBatchHistoryPreview } from './batchHistoryState.js';
import { historyRestore } from './historyRestore.js';
import { INITIAL_HISTORY_REPORTS, acceptHistoryReportPage } from './batchHistoryReports.js';
import { TextDiffClient } from '../textDiff/TextDiffClient.js';

export class BatchHistoryStore {
  constructor({ workspace, documentSession, folderSearch, platform = workspace.platform,
    onRestored, diffClient = new TextDiffClient() }) {
    Object.assign(this, { workspace, documentSession, folderSearch, platform, onRestored, diffClient });
    this.root = workspace.capture(); this.listeners = new Set(); this.ticket = 0; this.previewTicket = 0; this.reportTicket = 0;
    this.snapshot = { expanded: false, runs: [], warnings: [], loading: false, error: null,
      open: false, selected: null, comparison: null, comparisonFocus: 'list', comparing: false, restoring: false, blocked: false,
      restoreResult: null, restoreError: null, restorePhase: null, cancelRequested: false,
      restoreRefreshErrors: [], restoreTreeErrors: [], restoreRun: null, restoreRoot: null, ...INITIAL_HISTORY_REPORTS };
    this.restoreOperation = historyRestore()?.create(this) ?? null;
  }
  getSnapshot = () => this.snapshot;
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  publish = patch => {
    if (this.disposed || Object.keys(patch).every(key => Object.is(this.snapshot[key], patch[key]))) return;
    this.snapshot = { ...this.snapshot, ...patch }; this.listeners.forEach(listener => listener());
  };
  connect = () => {
    if (this.connected || this.disposed) return;
    this.connected = true; this.unsubscribeWorkspace = this.workspace.subscribe(this.reconcile);
    this.unsubscribeDocuments = this.documentSession.subscribe(() => this.restoreOperation?.reconcile(this.workspace.capture()));
    this.reconcile();
  };
  reconcile = () => {
    const root = this.workspace.capture();
    this.restoreOperation?.reconcile(root);
    if (root === this.root && (!root || this.workspace.isCurrent(root))) return;
    this.cancelRestore(); this.closeComparison(); this.root = root; this.ticket++; this.reportTicket++;
    this.publish({ runs: [], warnings: [], loading: false, error: null, open: false, selected: null,
      comparison: null, comparing: false, ...INITIAL_HISTORY_REPORTS });
    if (this.snapshot.expanded && root && this.workspace.isCurrent(root)) this.load();
  };
  current = root => !this.disposed && root === this.root && this.workspace.isCurrent(root);
  restoreStatusFor = runId => {
    const state = this.snapshot;
    if (!state.restoreRun || !this.current(state.restoreRoot)
      || runId !== undefined && state.restoreRun.id !== runId
      || !state.restoring && !state.restoreResult && !state.restoreError) return null;
    return state;
  };
  setBlocked = blocked => {
    const previous = this.snapshot.blocked;
    this.publish({ blocked: !!blocked });
    if (previous && !blocked && this.snapshot.expanded) this.load();
  };
  setExpanded = expanded => {
    if (this.snapshot.blocked || this.snapshot.restoring) return;
    this.publish({ expanded: !!expanded }); if (expanded) this.load();
  };
  noteExecution = result => {
    if (!result || result === this.lastExecution || this.snapshot.blocked) return;
    this.lastExecution = result;
    if (this.snapshot.expanded) this.load();
  };
  load = async () => {
    const root = this.workspace.capture();
    if (!this.current(root) || this.snapshot.blocked || this.snapshot.restoring) return null;
    const ticket = ++this.ticket;
    this.publish({ loading: true, error: null });
    try {
      const value = await this.platform.listWorkspaceReplaceHistory({ workspaceId: root.id });
      if (!this.current(root) || ticket !== this.ticket) return null;
      const accepted = acceptBatchHistory(value, root);
      if (!accepted) throw { code: 'workspaceReplaceBackupCorrupt' };
      const selected = this.snapshot.selected && accepted.runs.find(run => run.id === this.snapshot.selected.id);
      if (this.snapshot.open && !selected) this.closeDetails();
      const reportChanged = selected && this.snapshot.open && (selected.batch?.processedFiles !== this.snapshot.selected.batch?.processedFiles
        || selected.batchReportAvailable !== this.snapshot.selected.batchReportAvailable);
      if (reportChanged) this.reportTicket++;
      this.publish({ ...accepted, loading: false, ...(selected ? { selected } : {}), ...(reportChanged ? INITIAL_HISTORY_REPORTS : {}) });
      if (reportChanged && selected.batchReportAvailable) void this.loadReports();
      return accepted;
    } catch (error) {
      if (this.current(root) && ticket === this.ticket) this.publish({ loading: false, error });
      return null;
    }
  };
  openDetails = id => {
    if (this.snapshot.blocked || this.snapshot.restoring) return;
    const selected = this.snapshot.runs.find(run => run.id === id);
    if (!selected || !this.current(this.root)) return;
    this.closeComparison(); this.reportTicket++;
    this.publish({ open: true, selected, comparison: null, comparing: false, error: null, ...INITIAL_HISTORY_REPORTS });
    if (selected.batchReportAvailable) void this.loadReports();
  };
  closeDetails = () => {
    if (this.snapshot.restoring) { this.cancelRestore(); return; }
    this.closeComparison(); this.reportTicket++;
    this.publish({ open: false, selected: null, comparison: null, comparing: false, error: null, ...INITIAL_HISTORY_REPORTS });
  };
  loadReports = async () => {
    const root = this.root, run = this.snapshot.selected, offset = this.snapshot.reports.length;
    if (!this.current(root) || !this.snapshot.open || !run?.batchReportAvailable || this.snapshot.restoring
      || this.snapshot.reportLoading || offset > 0 && !this.snapshot.reportHasMore) return null;
    const ticket = ++this.reportTicket;
    const current = () => this.current(root) && this.snapshot.open && this.snapshot.selected?.id === run.id && ticket === this.reportTicket;
    this.publish({ reportLoading: true, reportError: null });
    try {
      const value = await this.platform.readWorkspaceBatchHistoryResults({ workspaceId: root.id, runId: run.id, offset });
      if (!current()) return null;
      const page = acceptHistoryReportPage(value, root, run, offset, this.snapshot.reports);
      this.publish({ reports: Object.freeze([...this.snapshot.reports, ...page.files]), reportHasMore: page.hasMore,
        reportLoading: false, reportError: null }); return page;
    } catch (error) { if (current()) this.publish({ reportLoading: false, reportError: error }); return null; }
  };
  loadMoreReports = () => this.loadReports();
  setComparisonFocus = focus => {
    if (this.snapshot.comparison && ['list', 'diff'].includes(focus)) this.publish({ comparisonFocus: focus });
  };
  closeComparison = () => {
    this.previewTicket++; this.diffClient.cancel();
    this.publish({ comparison: null, comparing: false, comparisonFocus: 'list' });
  };
  failComparison = error => { if (this.snapshot.open && this.current(this.root)) this.publish({ error }); };
  toggleReport = id => {
    if (this.snapshot.reports.some(file => file.id === id)) {
      this.publish({ expandedReportId: this.snapshot.expandedReportId === id ? null : id });
    }
  };
  compare = async id => {
    const root = this.root, run = this.snapshot.selected, file = run?.files.find(file => file.id === id);
    if (!file || !this.snapshot.open || !this.current(root) || this.snapshot.restoring) return null;
    const ticket = ++this.previewTicket;
    this.diffClient.cancel();
    this.publish({ comparing: true, error: null });
    try {
      const value = await this.platform.readWorkspaceReplaceHistoryFile({ workspaceId: root.id, runId: run.id, fileId: file.id });
      if (!this.current(root) || !this.snapshot.open || this.snapshot.selected?.id !== run.id || ticket !== this.previewTicket) return null;
      const content = acceptBatchHistoryPreview(value, root, run, file);
      if (!content) throw { code: 'workspaceReplaceBackupCorrupt' };
      const diff = await this.diffClient.compute(content.backupText, content.currentText);
      if (!this.current(root) || !this.snapshot.open || this.snapshot.selected?.id !== run.id || ticket !== this.previewTicket) return null;
      const comparison = Object.freeze({ ...content, fileId: file.id, diff });
      this.publish({ comparison, comparisonFocus: 'diff', comparing: false }); return comparison;
    } catch (error) {
      if (this.current(root) && this.snapshot.open && ticket === this.previewTicket) this.publish({ comparing: false, error });
      return null;
    }
  };
  canRestore = () => !!this.restoreOperation;
  restore = () => this.restoreOperation?.restore() ?? Promise.resolve(null);
  cancelRestore = () => this.restoreOperation?.cancel();
  dispose = () => {
    if (this.disposed) return;
    this.cancelRestore(); this.ticket++; this.previewTicket++; this.reportTicket++; this.diffClient.dispose(); this.disposed = true;
    this.unsubscribeWorkspace?.(); this.unsubscribeDocuments?.(); this.listeners.clear();
  };
}
