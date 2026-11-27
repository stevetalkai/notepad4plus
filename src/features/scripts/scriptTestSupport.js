// Real DocumentSession/Monaco models exercise document revisions and undo.
import { DocumentSession } from '../documents/DocumentSession.js';
import { SplitEditors } from '../split/SplitEditors.js';
import { annotationModel } from '../annotations/annotationTestSupport.js';
import { attachBufferFormatting } from '../editor/bufferFormatting.js';
import { Selection } from '../../../node_modules/monaco-editor/esm/vs/editor/common/core/selection.js';
import { ScriptController } from './ScriptController.js';
import { calculateTextDiff } from '../textDiff/calculateTextDiff.js';

// Controller verification uses the real algorithms; worker transport and
// cancellation have separate tests and the browser exercises the actual worker.
export const createTestDiffClient = () => ({ compute: async (...args) => calculateTextDiff(...args),
  cancel: () => false, dispose() {} });

export const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
export async function flushScriptTasks() { for (let i = 0; i < 12; i++) await Promise.resolve(); }
export const resultOf = overrides => ({ status: 'success', mode: 'transform', text: 'new', shouldApplyText: true,
  selection: null, summary: null, diagnostics: [], copyText: null, logs: [], ...overrides });
export const diagnosticOf = overrides => ({ id: 'same-id', line: 1, startColumn: 1, endColumn: 2,
  severity: 'warning', message: 'message', excerpt: null, ...overrides });
export const completed = (result = resultOf(), error = null, runId = 'run-1') => ({ runId, state: 'completed', result, error, metrics: {} });

export function scriptFixture({ documents = [{ id: 'source', name: 'source.txt', text: 'old' }], platform = {}, onReport,
  getRunBlocked, diffClient = createTestDiffClient() } = {}) {
  const timers = new Map(), requests = [], readCalls = [], cancelCalls = [], modelEvents = [];
  const responses = [], pendingReads = [];
  const state = { blocked: false, locale: 'sv' };
  let timerId = 0;
  const native = {
    getScriptDefaultLocale: () => state.locale,
    async startScript(request) { requests.push(request); return { runId: 'run-1', state: 'starting', result: null, error: null, metrics: {} }; },
    readScriptResult(id) {
      readCalls.push(id);
      if (responses.length) { const reply = responses.shift(); return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply); }
      const wait = deferred(); pendingReads.push(wait); return wait.promise;
    },
    async cancelScript(id) { cancelCalls.push(id); return true; },
    ...platform,
  };
  const session = new DocumentSession({ createBuffer(file) {
    const model = attachBufferFormatting(annotationModel(file.text), file); modelEvents.push(model); return model;
  }, platform: { async releaseDocument() {}, async saveDocument(request) { return { ...request, version: null }; } } });
  documents.forEach(file => session.add(file)); session.activate(documents[0].id);
  const split = new SplitEditors(session);
  let controller;
  const makeEditor = () => {
    let model = null, selections = [], disposed = false;
    const changes = new Set(), disposals = new Set(), reveals = [];
    return {
      getModel: () => model, getSelection: () => selections[0] ?? null, getSelections: () => selections,
      setSelection(range) { selections = [range]; }, setSelections(ranges) { selections = ranges; },
      setModel(next) { if (next === model) return; model = next; selections = []; changes.forEach(fn => fn()); },
      focus() { this.onFocus?.(); }, revealRangeInCenter(range) { reveals.push(range); }, reveals,
      getRawOptions: () => ({ readOnly: !!controller?.snapshot.busy }), isDisposed: () => disposed,
      onDidChangeModel(fn) { changes.add(fn); return { dispose: () => changes.delete(fn) }; },
      onDidDispose(fn) { disposals.add(fn); return { dispose: () => disposals.delete(fn) }; },
      disposeEditor() { disposed = true; disposals.forEach(fn => fn()); },
      get subscriptionCount() { return changes.size + disposals.size; },
    };
  };
  const primary = makeEditor(), secondary = makeEditor();
  split.primaryEditor.current = primary; split.secondaryEditor.current = secondary;
  const installModels = () => {
    primary.setModel(session.getBuffer(session.activeId)); secondary.setModel(session.getBuffer(split.secondaryId));
  };
  installModels(); split.connect();
  const unsubscribeModels = session.subscribe(installModels);
  const unsubscribeSplit = split.subscribe(() => { installModels(); controller?.reconcile(); });
  const targetFor = input => {
    if (!input) return split.resolveTarget();
    const secondaryRole = input.role === 'secondary';
    const documentId = secondaryRole ? split.secondaryId : session.activeId;
    const editor = secondaryRole ? secondary : primary;
    return { documentId, editor, model: editor.getModel(), role: secondaryRole ? 'secondary' : 'primary' };
  };
  controller = new ScriptController({ session, getTarget: targetFor, getBlocked: () => state.blocked, getRunBlocked, platform: native, onReport, diffClient,
    runtimeOptions: { setTimer(fn) { const id = ++timerId; timers.set(id, fn); return id; }, clearTimer: id => timers.delete(id) } });
  controller.connect();
  return {
    session, split, primary, secondary, controller, state, native, timers, requests, readCalls, cancelCalls,
    get model() { return session.getBuffer(documents[0].id); }, get entry() { return session.entries.get(documents[0].id); },
    primaryTarget: () => targetFor({ role: 'primary' }), secondaryTarget: () => targetFor({ role: 'secondary' }),
    selection: (...args) => new Selection(...args),
    run(options = {}, script = {}) { return controller.run({ source: 'function run(ctx) { return ctx.text; }', scriptId: 'custom', scriptName: 'Custom', ...script }, options); },
    reply(value) { const pending = pendingReads.shift(); if (pending) pending.resolve(value); else responses.push(value); },
    async tick() {
      await flushScriptTasks(); const entry = timers.entries().next().value;
      if (entry) { const [id, fn] = entry; timers.delete(id); fn(); }
      await flushScriptTasks();
    },
    async complete(result = resultOf(), error = null) { this.reply(completed(result, error)); await this.tick(); },
    dispose() { controller.dispose(); unsubscribeModels(); unsubscribeSplit(); split.dispose(); session.dispose(); },
  };
}
