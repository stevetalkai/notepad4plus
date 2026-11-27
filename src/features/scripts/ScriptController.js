import { captureScriptInput, isScriptInputCurrent, isScriptTargetCurrent } from './scriptInputSnapshot.js';
import { normalizeScriptResult, translateScriptResult, hasScriptReport, scriptModifiedText } from './scriptResultOperations.js';
import { applyScriptPreview } from './scriptApply.js';
import { ScriptRuntimeClient, scriptError } from './scriptRuntimeClient.js';
import { TextDiffClient } from '../textDiff/TextDiffClient.js';

// Source: fixed main de52d696, EditorViewModel.swift ordinary file/selection
// execution. Preview and reports additionally retain a permanent freshness lease.
export class ScriptController {
  constructor({ session, getTarget, getBlocked = () => false, getRunBlocked = getBlocked, platform, onReport,
    runtimeOptions = {}, diffClient = new TextDiffClient() }) {
    Object.assign(this, { session, getTarget, getBlocked, getRunBlocked, platform, onReport });
    this.diffClient = diffClient;
    this.snapshot = { phase: 'idle', busy: false, applying: false, report: null, preview: null,
      error: null, notice: null };
    this.listeners = new Set(); this.disposed = false; this.generation = 0;
    this.input = null; this.runLease = null; this.watched = [];
    this.runtime = new ScriptRuntimeClient(platform, { ...runtimeOptions,
      onUpdate: update => this.receive(update), onError: error => this.runtimeError(error) });
  }
  getSnapshot = () => this.snapshot;
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  publish = patch => {
    if (this.disposed || Object.keys(patch).every(key => Object.is(this.snapshot[key], patch[key]))) return;
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach(listener => listener());
  };
  connect = () => {
    if (this.connected || this.disposed) return;
    this.connected = true;
    this.unsubscribe = this.session.subscribe(this.reconcile);
    this.unsubscribeBeforeRemove = this.session.subscribeBeforeRemove?.(id => {
      if (id === this.input?.documentId) this.invalidate();
    });
    this.reconcile();
  };
  current = input => !this.disposed && input === this.input
    && isScriptInputCurrent(this.session, input, this.getTarget(input));
  releaseWatch = () => { this.watched.forEach(resource => resource?.dispose()); this.watched = []; };
  watch = input => {
    this.releaseWatch();
    const changed = () => { if (input === this.input) this.reconcile(); };
    const invalidated = () => { if (input === this.input) this.invalidate(); };
    this.watched = [input.model.onDidChangeContent(changed), input.model.onWillDispose?.(invalidated),
      input.editor.onDidChangeModel?.(changed), input.editor.onDidDispose?.(invalidated)];
  };
  invalidate = () => {
    const input = this.input;
    if (!input || input.invalidated) return;
    input.invalidated = true;
    this.releaseWatch();
    const patch = {};
    if (this.snapshot.preview) patch.preview = Object.freeze({ ...this.snapshot.preview, valid: false });
    if (this.snapshot.report) patch.report = Object.freeze({ ...this.snapshot.report, valid: false });
    if (this.runLease) {
      this.runLease.cancelled = true; this.runtime.cancel(); this.diffClient.cancel(); patch.phase = 'stopping'; patch.busy = true;
    }
    patch.error = { code: 'scriptInputChanged' };
    this.publish(patch);
  };
  reconcile = () => {
    if (this.disposed || !this.input) return;
    // Own content events change revision during one edit. They do not exempt a
    // target replacement, even one that switches away and back synchronously.
    const valid = this.snapshot.applying
      ? isScriptTargetCurrent(this.session, this.input, this.getTarget(this.input)) : this.current(this.input);
    if (!valid) this.invalidate();
  };
  fail = error => { const normalized = scriptError(error); this.publish({ error: normalized, notice: null }); return normalized; };
  runtimeError = error => {
    if (!this.runLease || this.disposed) return;
    this.runLease.cancelled = true;
    this.publish({ phase: 'stopping', busy: true, error, notice: null });
  };
  receive = update => {
    const lease = this.runLease;
    if (!lease || this.disposed) return;
    lease.runId = update.runId;
    if (update.state !== 'completed') this.publish({ phase: lease.cancelled ? 'stopping' : update.state, busy: true });
  };
  run = async ({ source, scriptId, scriptName, params = {} }, { selection = false, target } = {}) => {
    if (this.disposed || this.snapshot.busy || this.getRunBlocked()) return null;
    let input;
    try {
      if (typeof source !== 'string') throw { code: 'scriptEmpty' };
      input = captureScriptInput({ session: this.session, target: target ?? this.getTarget(), selection, params });
    } catch (error) { this.fail(error); return null; }
    this.input = input; this.watch(input);
    const lease = { input, scriptId, scriptName: scriptName || '', generation: ++this.generation, cancelled: false, runId: null };
    this.runLease = lease;
    this.publish({ phase: 'starting', busy: true, report: null, preview: null, error: null, notice: null });
    try {
      const defaultLocale = await this.platform.getScriptDefaultLocale();
      this.reconcile();
      if (lease.cancelled || !this.current(input) || this.getRunBlocked()) return null;
      if (typeof defaultLocale !== 'string' || !defaultLocale) throw { code: 'scriptInvalidLocale' };
      const update = await this.runtime.start({ source, context: input.context, defaultLocale });
      this.reconcile();
      if (lease.cancelled || !this.current(input) || this.runLease !== lease) return null;
      if (update.error) { this.fail(update.error); return null; }
      const result = translateScriptResult(normalizeScriptResult(update.result), input);
      const report = hasScriptReport(result) ? Object.freeze({ result, inputSnapshot: input,
        scriptName: lease.scriptName, valid: true }) : null;
      // Main presents a usable report even when producing its diff fails.
      this.publish({ report });
      if (report) this.onReport?.(report);
      this.reconcile();
      if (lease.cancelled || !this.current(input) || this.runLease !== lease) return null;
      const modified = scriptModifiedText(result, input);
      const diff = modified !== null && modified !== input.text
        ? await this.diffClient.compute(input.text, modified) : null;
      this.reconcile();
      if (lease.cancelled || !this.current(input) || this.runLease !== lease) return null;
      const preview = diff?.summary.hasChanges ? Object.freeze({ original: input.text, modified,
        diffRows: diff.rows, diffSummary: diff.summary, sideBySideRows: diff.pairedRows,
        name: input.fileName, valid: true, inputSnapshot: input, result, scriptName: lease.scriptName }) : null;
      const error = result.status === 'failure' ? { code: 'scriptFailed' } : null;
      const notice = error ? null : { code: preview ? 'scriptPreviewReady'
        : result.shouldApplyText ? 'scriptNoTextChange' : 'scriptAnalysisCompleted' };
      this.publish({ report, preview, error, notice });
      return { result, report, preview };
    } catch (error) {
      if (!this.disposed && this.runLease === lease && !lease.cancelled) this.fail(error);
      return null;
    } finally {
      if (this.runLease === lease) {
        this.runLease = null;
        this.publish({ phase: 'idle', busy: false,
          ...(lease.cancelled && !this.snapshot.error ? { notice: { code: 'scriptCancelled' } } : {}) });
        this.releaseUnusedInput();
      }
    }
  };
  cancel = () => {
    const lease = this.runLease;
    if (!lease || this.disposed) return false;
    lease.cancelled = true; this.runtime.cancel(); this.diffClient.cancel();
    this.publish({ phase: 'stopping', busy: true, notice: null }); return true;
  };
  releaseUnusedInput = () => {
    if (!this.runLease && !this.snapshot.report && !this.snapshot.preview) { this.releaseWatch(); this.input = null; }
  };
  closePreview = () => { this.publish({ preview: null }); this.releaseUnusedInput(); };
  closeReport = () => { this.publish({ report: null }); this.releaseUnusedInput(); };
  applyPreview = async () => {
    this.reconcile();
    const preview = this.snapshot.preview;
    if (!preview || this.snapshot.busy || this.disposed) return { applied: false, reason: 'unavailable' };
    try {
      const result = await applyScriptPreview({ session: this.session, preview, getTarget: this.getTarget,
        getBlocked: this.getBlocked, isCurrent: () => !this.disposed && this.snapshot.preview === preview && this.current(preview.inputSnapshot),
        // Keep the slot until this method also clears its old preview/report.
        // A synchronous subscriber must not start another job between the edit
        // and the continuation after await.
        onApplying: applying => { if (applying) this.publish({ applying: true, busy: true }); } });
      if (this.disposed) return result;
      if (result.applied) {
        preview.inputSnapshot.invalidated = true;
        this.publish({ preview: null, report: this.snapshot.report ? Object.freeze({ ...this.snapshot.report, valid: false }) : null,
          error: null, notice: { code: 'scriptApplied' } });
        this.releaseUnusedInput();
      } else if (result.error) this.fail(result.error);
      return result;
    } catch (error) { if (!this.disposed) this.fail(error); return { applied: false, reason: error?.code ?? 'scriptUnavailable' }; }
    finally { this.publish({ applying: false, busy: !!this.runLease }); this.reconcile(); }
  };
  revealDiagnostic = diagnostic => {
    this.reconcile();
    const report = this.snapshot.report;
    if (this.disposed || this.snapshot.busy || this.getBlocked() || !report?.valid
      || !report.result.diagnostics.includes(diagnostic) || !this.current(report.inputSnapshot)) return false;
    const input = report.inputSnapshot;
    const range = input.model.validateRange({ startLineNumber: diagnostic.line, endLineNumber: diagnostic.line,
      startColumn: diagnostic.startColumn, endColumn: diagnostic.endColumn });
    input.editor.focus();
    this.reconcile();
    if (!this.current(input) || this.snapshot.report !== report || this.getBlocked()) return false;
    input.editor.setSelection(range);
    this.reconcile();
    if (!this.current(input) || this.snapshot.report !== report) return false;
    input.editor.revealRangeInCenter(range);
    return this.current(input);
  };
  dispose = () => {
    if (this.disposed) return;
    if (this.runLease) this.runLease.cancelled = true;
    this.runtime.dispose(); this.diffClient.dispose(); this.disposed = true; this.generation++;
    this.unsubscribe?.(); this.unsubscribeBeforeRemove?.(); this.releaseWatch(); this.listeners.clear();
    if (this.input) this.input.invalidated = true;
  };
}
