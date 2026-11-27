import { createSearchEngine } from './searchEngine.js';
import { resolveSearchRequest, SEARCH_MATCH_MODES } from './searchMatchConfig.js';
import { isEditorTargetValid } from '../split/editorTarget.js';
import { withAutoSavePaused } from '../documents/saveOperations.js';
import { errorMessage } from '../../i18n/zh-Hans.js';
import { readSearchHistory, rememberSearch, writeSearchHistory } from './searchHistory.js';
import { searchNotice, invalidSearchNotice, searchSummaryNotice, searchMatchesNotice } from './searchStatus.js';
import { copySearchResults, extractSearchResults } from './searchResultOperations.js';

const emptySummary = () => ({ totalMatches: 0, currentMatch: 0, replacedCount: 0, lastAction: null });
const sameTarget = (left, right) => left?.documentId === right?.documentId && left?.editor === right?.editor
  && left?.model === right?.model && left?.role === right?.role;

export class EditorSearchController {
  constructor({ session, getTarget, getBlocked = () => false,
    storage, engineFactory = createSearchEngine, onExtracted, captureInputFocus, onReplacementCompleted, prepareOpen }) {
    Object.assign(this, { session, getTarget, getBlocked, storage, engineFactory, onExtracted, captureInputFocus, onReplacementCompleted, prepareOpen });
    const stored = readSearchHistory(storage);
    this.snapshot = { open: false, query: '', replaceText: '', isRegex: false, matchCase: false, matchMode: 'contains',
      history: stored.history, storageWarning: stored.warning, summary: emptySummary(), results: null, selectedId: null,
      error: null, notice: null, busy: false, disabled: true, canReplace: false, isMultiKeyword: false, targetName: '' };
    this.listeners = new Set();
    this.generation = 0;
    this.running = 0;
    this.disposed = false;
  }
  getSnapshot = () => this.snapshot;
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  connect = () => {
    if (this.unsubscribe || this.disposed) return;
    this.unsubscribe = this.session.subscribe(this.reconcile);
    this.reconcile();
  };
  publish = patch => {
    if (this.disposed) return;
    if (Object.keys(patch).every(key => Object.is(this.snapshot[key], patch[key]))) return;
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach(listener => listener());
  };
  usable = target => isEditorTargetValid(this.session, target) && !this.getBlocked();
  current = lease => !this.disposed && !lease.invalidated && lease === this.lease && lease.generation === this.generation
    && this.usable(lease.target) && sameTarget(lease.target, this.getTarget())
    && this.session.entries.get(lease.target.documentId) === lease.entry
    && (!lease.writing || this.writable(lease.target));
  writable = target => {
    const entry = this.session.entries.get(target?.documentId);
    return this.usable(target) && !entry.metadata.readOnlyInEditor && !entry.metadata.saving
      && !this.session.saves.has(target.documentId) && !this.session.diskReads.has(target.documentId)
      && (!target.editor.getRawOptions?.().readOnly || this.snapshot.busy);
  };
  reconcile = () => {
    if (this.disposed) return;
    if (this.lease?.writing && !this.writable(this.lease.target)) {
      // Once a write becomes forbidden, restoring permission cannot resume this batch.
      this.lease.invalidated = true; this.engine?.cancelPending();
    }
    const resolved = this.getTarget();
    const target = this.usable(resolved) ? resolved : null;
    if ((this.lease?.invalidated && !this.running) || !sameTarget(this.lease?.target, target)
      || (this.lease && this.lease.entry !== this.session.entries.get(target?.documentId))) {
      this.generation++;
      this.engine?.dispose(); this.engine = null; this.lease = null;
      this.publish({ results: null, selectedId: null, summary: emptySummary(), error: null, notice: null });
      if (target) {
        const lease = { target: { ...target }, entry: this.session.entries.get(target.documentId), generation: this.generation };
        this.lease = lease;
        this.version = target.model.getVersionId();
        this.engine = this.engineFactory(target.editor, (type, payload) => this.receive(lease, type, payload),
          { isCurrent: () => this.current(lease), onSearchSelection: () => { this.restoreInputFocus = this.captureInputFocus?.(); } });
        if (this.snapshot.open && !this.running) this.deferPreview(lease);
      }
    }
    const isMultiKeyword = !this.snapshot.isRegex && this.snapshot.matchMode.startsWith('multiKeyword');
    this.publish({ disabled: !target, canReplace: !!target && !isMultiKeyword && this.writable(target), isMultiKeyword,
      targetName: this.lease?.entry.metadata.name ?? '' });
    if (target && this.version !== target.model.getVersionId()) {
      this.version = target.model.getVersionId();
      // documentEntry publishes synchronously before the engine's own model listener.
      // Refresh on the next microtask, after that listener cancels stale work.
      if (this.snapshot.open && !this.running) this.deferPreview(this.lease);
    }
  };
  deferPreview = lease => {
    const ticket = this.previewTicket = (this.previewTicket ?? 0) + 1;
    queueMicrotask(() => { if (ticket === this.previewTicket && this.current(lease) && this.snapshot.open && !this.running) this.preview(); });
  };
  receive = (lease, type, payload) => {
    if (!this.current(lease)) return;
    if (type === 'searchError') {
      if (lease.replacementOperation) lease.replacementOperation.failed = true;
      this.fail(payload.localizationKey ? searchNotice(payload.localizationKey) : searchNotice('app.search_error_placeholder',
        { detail: payload.message || '' }));
    } else if (type === 'searchProgress' && !payload.finished && payload.totalLines > 0) {
      this.publish({ notice: searchNotice('app.streamed_search.searching_placeholder', {
        percent: Math.floor(100 * payload.scannedLines / payload.totalLines) }) });
    } else if (type === 'searchResult') {
      const operation = lease.replacementOperation;
      if (operation && payload.action === operation.method && !payload.cancelled) operation.result = payload;
      const summary = { ...payload, lastAction: payload.action };
      this.publish({ summary, error: null, notice: this.snapshot.query ? searchSummaryNotice(summary) : null });
      if (payload.action === 'preview') this.restoreInputFocus?.();
      this.restoreInputFocus = null;
      if (payload.replacedCount > 0) this.closePanel();
    } else if (type === 'searchMatches') {
      this.publish({ results: payload, selectedId: null, error: null, notice: searchMatchesNotice(payload) });
    }
  };
  fail = error => {
    const message = error.localizationKey ? error : searchNotice('app.search_error_placeholder', { detail: errorMessage(error) });
    this.publish({ error: message, notice: message });
  };
  replacementCompleted = (lease, operation, count) => {
    if (!this.current(lease) || lease.replacementOperation !== operation || operation.completed || operation.failed
      || !['replaceOne', 'replaceAll'].includes(operation.method)
      || !operation.result || operation.result.replacedCount !== count || !Number.isSafeInteger(count) || count <= 0) return;
    operation.completed = true;
    this.onReplacementCompleted?.({ action: operation.method, replacedCount: count, documentId: lease.target.documentId });
  };
  openSearch = () => {
    this.reconcile();
    if (!this.lease || this.snapshot.busy) return false;
    const target = this.lease.target, entry = this.lease.entry;
    if (this.prepareOpen?.(target) === false) return false;
    this.reconcile();
    if (!this.lease || !this.current(this.lease) || !sameTarget(target, this.lease.target) || entry !== this.lease.entry) return false;
    this.publish({ open: true, error: null }); this.preview(); return true;
  };
  closePanel = () => {
    this.previewTicket = (this.previewTicket ?? 0) + 1;
    this.engine?.cancelPending(); this.engine?.clearDecorations();
    this.publish({ open: false });
    if (this.lease && this.current(this.lease)) this.lease.target.editor.focus();
  };
  cancelPreview = () => {
    if (this.snapshot.busy) return;
    this.previewTicket = (this.previewTicket ?? 0) + 1;
    this.engine?.cancelPending();
  };
  closeResults = () => { this.publish({ results: null, selectedId: null }); this.engine?.clearDecorations(); };
  clearNotice = () => this.publish({ notice: null });
  setQuery = query => this.change({ query });
  setReplaceText = replaceText => this.change({ replaceText });
  setRegex = isRegex => this.change({ isRegex });
  setMatchCase = matchCase => this.change({ matchCase });
  selectMatchMode = matchMode => {
    if (!SEARCH_MATCH_MODES.includes(matchMode) || this.snapshot.busy) return;
    this.change({ matchMode });
  };
  change = patch => {
    if (this.snapshot.busy) return;
    this.publish({ ...patch, error: null }); this.reconcile(); this.preview();
  };
  request = (silent = false) => {
    const result = resolveSearchRequest(this.snapshot);
    if (result.valid) return result.request;
    this.engine?.cancelPending(); this.engine?.clearDecorations();
    this.publish({ summary: emptySummary(), error: null });
    if (!silent || result.reason !== 'emptyQuery') this.fail(invalidSearchNotice(result));
    return null;
  };
  preview = () => {
    if (this.running || !this.snapshot.open || !this.lease || !this.current(this.lease)) return;
    const request = this.request(true);
    if (request) this.engine.preview(request);
  };
  remember = query => {
    const history = rememberSearch(this.snapshot.history, query);
    this.publish({ history, storageWarning: !writeSearchHistory(this.storage, history) });
  };
  clearHistory = () => {
    this.publish({ history: [], storageWarning: !writeSearchHistory(this.storage, []) });
  };
  // R14 import and its undo replace the whole list (already merged, at most ten).
  replaceHistory = history => {
    const written = writeSearchHistory(this.storage, history);
    this.publish({ history, storageWarning: !written });
    return written;
  };
  useHistory = query => { if (this.snapshot.history.includes(query)) this.setQuery(query); };
  run = (method, write = false) => {
    this.reconcile();
    if (!this.lease || this.snapshot.busy) return;
    if (write && !this.snapshot.canReplace) {
      this.fail(this.snapshot.isMultiKeyword ? searchNotice('app.search_multi_keyword_replace_disabled') : { code: 'editorUnavailable' }); return;
    }
    const request = this.request();
    if (!request) return;
    this.remember(request.query);
    const lease = this.lease, engine = this.engine;
    const operation = write ? { method } : null;
    if (write) { lease.writing = true; lease.replacementOperation = operation; }
    this.running++;
    const complete = () => { if (operation) this.replacementCompleted(lease, operation, operation.result?.replacedCount); };
    const finish = () => {
      if (write && lease.replacementOperation === operation) { lease.writing = false; lease.replacementOperation = null; }
      this.running--; this.reconcile();
    };
    const fail = error => { if (this.current(lease)) this.fail(error); };
    try {
      const result = engine[method](request);
      if (result?.then) return result.then(complete, fail).finally(finish);
      complete();
    } catch (error) { fail(error); }
    finish();
  };
  next = () => this.run('findNext');
  previous = () => this.run('findPrevious');
  replaceCurrent = () => this.run('replaceOne', true);
  findAll = () => {
    const previous = this.snapshot.results;
    const finish = () => { if (this.snapshot.results && previous !== this.snapshot.results) this.closePanel(); };
    const result = this.run('collect');
    if (result?.then) return result.then(finish);
    finish();
  };
  replaceAll = async () => {
    this.reconcile();
    if (!this.lease || this.snapshot.busy) return null;
    if (!this.snapshot.canReplace) {
      this.fail(this.snapshot.isMultiKeyword ? searchNotice('app.search_multi_keyword_replace_disabled') : { code: 'editorUnavailable' }); return null;
    }
    const request = this.request();
    if (!request) return null;
    this.remember(request.query);
    const lease = this.lease, engine = this.engine;
    const operation = { method: 'replaceAll' };
    lease.writing = true; lease.replacementOperation = operation;
    this.running++; this.publish({ busy: true });
    let cancelled = false;
    try {
      const result = await withAutoSavePaused(this.session, () => engine.replaceAll(request));
      cancelled = result.cancelled;
      if (!cancelled) this.replacementCompleted(lease, operation, result.replacedCount);
      return result;
    } catch (error) { if (this.current(lease)) this.fail(error); return null; }
    finally {
      lease.writing = false;
      lease.replacementOperation = null;
      this.running--; this.publish({ busy: false });
      if (lease.invalidated && lease === this.lease) {
        this.engine?.dispose(); this.engine = null; this.lease = null;
      }
      this.reconcile();
      if (cancelled && sameTarget(lease.target, this.getTarget())) this.fail({ code: 'documentChanged' });
    }
  };
  selectResult = match => {
    if (this.snapshot.busy || !this.snapshot.results?.matches.includes(match) || !this.lease || !this.current(this.lease)) return;
    const config = resolveSearchRequest(this.snapshot);
    const highlight = config.valid && this.snapshot.isMultiKeyword ? {
      highlightQuery: config.request.query, highlightMode: config.request.mode, highlightMatchCase: config.request.matchCase,
    } : {};
    const lease = this.lease;
    this.engine.reveal({ ...match, ...highlight });
    if (this.current(lease)) this.publish({ selectedId: match.id });
  };
  copyResult = match => this.copy(match);
  copyAll = () => this.copy();
  copy = async match => {
    const lease = this.lease, results = this.snapshot.results;
    if (this.snapshot.busy || !lease) return false;
    const isCurrent = () => this.current(lease) && results === this.snapshot.results;
    try {
      const copied = await copySearchResults({ platform: this.session.platform, results, match, isCurrent });
      if (copied) this.publish({ notice: searchNotice('app.copied_to_clipboard') });
      return copied;
    } catch (error) { if (isCurrent()) this.fail(error); return false; }
  };
  extractResults = async () => {
    const lease = this.lease, results = this.snapshot.results;
    if (this.snapshot.busy || !lease) return null;
    try { return await extractSearchResults({ session: this.session, results,
      isCurrent: () => this.current(lease) && results === this.snapshot.results,
      onExtracted: this.onExtracted }); }
    catch (error) { if (this.current(lease)) this.fail(error); return null; }
  };
  dispose = () => {
    if (this.disposed) return;
    this.disposed = true; this.generation++; this.unsubscribe?.(); this.engine?.dispose(); this.listeners.clear();
  };
}
