import { initialInspectionChecks, updateInspectionCheck } from './inspectionState.js';
import { captureInspectionTarget, validInspectionTarget, inspectionIssueSelection } from './inspectionTarget.js';
import { createLocalResourceMetadataProbe } from './localResourceMetadata.js';

const initial = () => ({ open: false, running: false, checks: initialInspectionChecks(), report: null, error: null });
const nextFrame = () => new Promise(resolve => globalThis.requestAnimationFrame(resolve));

// Original nine checks run on one immutable source snapshot. No parsed Markdown
// or renderer dependency is loaded until the user opens the inspection dialog.
export class MarkdownInspectionController {
  constructor({ session, split, platform = session.platform, getBlocked = () => false, makeRequestId = () => crypto.randomUUID(),
    loadDiagnostics = () => import('./diagnostics.js'), yieldToUI = nextFrame }) {
    Object.assign(this, { session, split: split.controller ?? split, platform, makeRequestId, getBlocked, loadDiagnostics, yieldToUI });
    this.snapshot = initial(); this.listeners = new Set(); this.ticket = 0;
  }
  getSnapshot = () => this.snapshot;
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  publish = patch => {
    if (this.disposed) return;
    this.snapshot = { ...this.snapshot, ...patch }; this.listeners.forEach(listener => listener());
  };
  connect = () => {
    if (this.connected || this.disposed) return;
    this.connected = true;
    this.removeSession = this.session.subscribe(this.reconcile);
    this.removeSplit = this.split.subscribe(this.reconcile);
  };
  valid = () => !this.disposed && validInspectionTarget(this.session, this.split, this.target);
  reconcile = () => { if (this.snapshot.open && !this.valid()) this.close({ focus: false }); };
  open = requested => {
    if (this.disposed || this.getBlocked()) return false;
    const target = captureInspectionTarget(this.session, this.split);
    if (!target || requested && ['documentId', 'editor', 'model', 'version'].some(key => requested[key] !== undefined && requested[key] !== target[key])) return false;
    this.close({ focus: false }); this.target = target;
    this.removeModel = target.model.onDidChangeContent?.(this.reconcile);
    this.removeEditor = target.editor.onDidChangeModel?.(this.reconcile);
    this.publish({ ...initial(), open: true }); void this.run(); return true;
  };
  run = async () => {
    if (!this.snapshot.open || !this.valid() || this.getBlocked()) return false;
    this.abort?.abort();
    const abort = this.abort = new AbortController(), ticket = ++this.ticket, target = this.target;
    const current = () => this.snapshot.open && ticket === this.ticket && !abort.signal.aborted && this.valid();
    this.publish({ running: true, checks: initialInspectionChecks(), report: null, error: null });
    try {
      const { runMarkdownInspection } = await this.loadDiagnostics();
      if (!current()) return false;
      const report = await runMarkdownInspection(target.source, {
        // Native metadata checks preserve the source collector and issue lines;
        // they do not expose a directory URL or fetch arbitrary file contents.
        baseURL: '', signal: abort.signal, yieldToUI: this.yieldToUI,
        checkLocalResources: createLocalResourceMetadataProbe({ platform: this.platform,
          documentId: target.documentId, path: target.path, makeRequestId: this.makeRequestId }),
        onCheckStart: ({ id }) => { if (current()) this.publish({ checks: updateInspectionCheck(this.snapshot.checks, id, { status: 'running' }) }); },
        onCheckComplete: result => { if (current()) this.publish({ checks: updateInspectionCheck(this.snapshot.checks, result.id, result) }); },
      });
      if (current()) this.publish({ report, running: false });
      return current();
    } catch (error) {
      if (current() && error?.name !== 'AbortError') this.publish({ error, running: false });
      return false;
    }
  };
  rerun = () => this.snapshot.running ? false : this.run();
  reveal = issue => {
    if (!this.valid() || this.getBlocked() || !this.snapshot.report?.issues.includes(issue)) return false;
    const { model, editor } = this.target, selection = inspectionIssueSelection(model, issue);
    this.close({ focus: false });
    editor.setSelection(selection); editor.revealLineInCenter?.(selection.startLineNumber); editor.focus(); return true;
  };
  close = ({ focus = true } = {}) => {
    const target = this.target, canFocus = focus && this.valid();
    this.ticket++; this.abort?.abort(); this.abort = null;
    this.removeModel?.dispose(); this.removeEditor?.dispose(); this.removeModel = this.removeEditor = null;
    this.target = null;
    if (this.snapshot.open) this.publish(initial());
    if (canFocus) target.editor.focus();
  };
  dispose = () => {
    if (this.disposed) return;
    this.close({ focus: false }); this.removeSession?.(); this.removeSplit?.();
    this.disposed = true; this.listeners.clear();
  };
}
