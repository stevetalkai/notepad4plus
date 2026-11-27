import { getScriptDemoScenario } from './scriptDemoScenarios.js';
import { scriptEol } from './scriptInputSnapshot.js';
import { normalizeScriptResult, hasScriptReport } from './scriptResultOperations.js';
import { ScriptRuntimeClient, scriptError } from './scriptRuntimeClient.js';
import { TextDiffClient } from '../textDiff/TextDiffClient.js';

const emptyDiff = () => ({ addedLines: 0, removedLines: 0, unchangedLines: 0, changedLines: 0, hasChanges: false });

// Fixed main: ScriptDemoSheet and EditorViewModel.runScriptDemo. Demonstrations
// own only their immutable built-in sample, never a body model or ordinary report.
export class ScriptDemoController {
  constructor({ session, platform = session.platform, getBlocked = () => false, onSampleOpened,
    runtimeOptions = {}, diffClient = new TextDiffClient() }) {
    Object.assign(this, { session, platform, getBlocked, onSampleOpened, diffClient });
    this.snapshot = { open: false, plugin: null, scenario: null, phase: 'idle', busy: false,
      openingSample: false, result: null, detailTab: 'diff', error: null, notice: null };
    this.listeners = new Set(); this.disposed = false; this.presentation = null; this.runLease = null;
    this.runtime = new ScriptRuntimeClient(platform, { ...runtimeOptions,
      onUpdate: update => {
        if (this.runLease && update.state !== 'completed') this.publish({
          phase: this.runLease.cancelled ? 'stopping' : update.state, busy: true });
      },
      onError: error => {
        if (!this.runLease) return;
        this.runLease.cancelled = true;
        this.publish({ phase: 'stopping', busy: true, ...(this.snapshot.open ? { error } : {}) });
      } });
  }
  getSnapshot = () => this.snapshot;
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  publish = patch => {
    if (this.disposed || Object.keys(patch).every(key => Object.is(this.snapshot[key], patch[key]))) return;
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach(listener => listener());
  };
  protected = () => this.snapshot.open || this.snapshot.busy || this.snapshot.openingSample;
  canOpen = plugin => !this.disposed && !this.protected() && !this.getBlocked() && !!getScriptDemoScenario(plugin);
  current = presentation => !this.disposed && this.snapshot.open && this.presentation === presentation;
  fail = error => { if (this.snapshot.open) this.publish({ error: scriptError(error) }); return false; };
  open = plugin => {
    if (!this.canOpen(plugin)) return null;
    const presentation = Object.freeze({ plugin: Object.freeze({ ...plugin }), scenario: getScriptDemoScenario(plugin) });
    this.presentation = presentation;
    this.publish({ ...presentation, open: true, result: null, detailTab: 'diff', error: null, notice: null });
    return this.run();
  };
  run = async () => {
    const presentation = this.presentation;
    if (!this.current(presentation) || this.snapshot.busy || this.snapshot.openingSample || this.getBlocked()) return null;
    const { plugin, scenario } = presentation;
    const lease = { presentation, cancelled: false };
    this.runLease = lease;
    // Main keeps the previous output selectable while rerunning this sample.
    this.publish({ phase: 'starting', busy: true, error: null });
    try {
      const defaultLocale = await this.platform.getScriptDefaultLocale();
      if (!this.current(presentation) || lease.cancelled || this.getBlocked()) return null;
      if (typeof defaultLocale !== 'string' || !defaultLocale) throw { code: 'scriptInvalidLocale' };
      const context = { text: scenario.inputText, selection: '', cursor: { line: 1, column: 1 },
        fileName: scenario.fileName, eol: scriptEol(scenario.inputText), params: {},
        api: { replaceAllHint: 'ctx.text = ctx.text.split(from).join(to)',
          normalizeEolHint: 'ctx.text.replace(/\\r\\n|\\r|\\n/g, ctx.eol)' } };
      const update = await this.runtime.start({ source: plugin.source, context, defaultLocale });
      if (!this.current(presentation) || lease.cancelled) return null;
      if (update.error) throw update.error;
      const executionResult = normalizeScriptResult(update.result);
      // Demo compares executionResult.text even for an analyze-only response.
      const diff = await this.diffClient.compute(scenario.inputText, executionResult.text);
      if (!this.current(presentation) || lease.cancelled) return null;
      const result = Object.freeze({ outputText: executionResult.text, executionResult,
        diffRows: diff.rows, diffSummary: diff.summary, error: null });
      this.publish({ result, detailTab: hasScriptReport(executionResult) && !diff.summary.hasChanges ? 'report' : 'diff' });
      return result;
    } catch (error) {
      if (this.current(presentation) && !lease.cancelled) {
        this.publish({ result: Object.freeze({ outputText: '', executionResult: null,
          diffRows: [], diffSummary: emptyDiff(), error: scriptError(error) }), detailTab: 'diff' });
      }
      return null;
    } finally {
      if (this.runLease === lease) {
        this.runLease = null;
        this.publish({ phase: 'idle', busy: false });
      }
    }
  };
  close = () => {
    if (this.disposed || !this.snapshot.open || this.snapshot.openingSample) return false;
    this.presentation = null;
    if (this.runLease) {
      this.runLease.cancelled = true; this.runtime.cancel(); this.diffClient.cancel();
    }
    this.publish({ open: false, result: null, error: null,
      ...(this.runLease ? { phase: 'stopping', busy: true } : {}) });
    return true;
  };
  selectDetail = detailTab => {
    if (this.snapshot.open && ['diff', 'report'].includes(detailTab)) this.publish({ detailTab });
  };
  clearNotice = () => this.publish({ notice: null });
  copy = async which => {
    const presentation = this.presentation;
    if (!this.current(presentation)) return false;
    const text = which === 'original' ? presentation.scenario.inputText : this.snapshot.result?.outputText ?? '';
    try {
      await this.platform.writeClipboardText({ text, columnBlockLineCount: null });
      return this.current(presentation);
    } catch (error) { if (this.current(presentation)) this.fail(error); return false; }
  };
  copyOriginal = () => this.copy('original');
  copyOutput = () => this.copy('output');
  openSample = async () => {
    const presentation = this.presentation;
    if (!this.current(presentation) || this.snapshot.busy || this.snapshot.openingSample
      || this.session.disposed || this.session.restoring || this.getBlocked()) return false;
    this.publish({ openingSample: true, error: null });
    try {
      const { fileName, inputText } = presentation.scenario;
      const id = await this.session.createDocument({ id: this.session.makeId(), name: fileName, text: inputText });
      this.publish({ notice: { localizationKey: 'app.opened_script_demo_placeholder', params: { name: fileName } },
        openingSample: false });
      this.close(); this.onSampleOpened?.(id);
      return id;
    } catch (error) { this.fail(error); return false; }
    finally { this.publish({ openingSample: false }); }
  };
  dispose = () => {
    if (this.disposed) return;
    if (this.runLease) this.runLease.cancelled = true;
    this.runtime.dispose(); this.diffClient.dispose(); this.disposed = true;
    this.presentation = null; this.listeners.clear();
  };
}
