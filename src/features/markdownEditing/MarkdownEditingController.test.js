import test from 'node:test';
import assert from 'node:assert/strict';
import { DocumentSession } from '../documents/DocumentSession.js';
import { SplitEditors } from '../split/SplitEditors.js';
import { annotationModel, editModel } from '../annotations/annotationTestSupport.js';
import { MarkdownEditingController } from './MarkdownEditingController.js';
import { loadMarkdownEditingRuntime } from './markdownEditingRuntime.js';
import { isMarkdownEditingEntry } from './markdownEditingContext.js';

const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const range = (startColumn, endColumn) => ({ startLineNumber: 2, startColumn, endLineNumber: 2, endColumn });

function fixture(t, { language = 'markdown', loadRuntime = loadMarkdownEditingRuntime } = {}) {
  const calls = [], nodeEvents = new Map(); let blocked = false, rawReadonly = false;
  const session = new DocumentSession({ createBuffer: file => annotationModel(file.text, file.id), platform: {} });
  session.add({ id: 'primary', name: 'notes.md', text: '# Title\none two\n', path: '/notes.md' });
  session.add({ id: 'other', name: 'other.md', text: '# Other\nnext\n', path: '/other.md' }); session.activate('primary');
  session.getBuffer('primary').requestedLanguage = language; session.getBuffer('other').requestedLanguage = 'markdown';
  const split = new SplitEditors(session); split.connect();
  const node = { clientWidth: 500, clientHeight: 500, getBoundingClientRect: () => ({ width: 500, height: 500 }),
    addEventListener: (name, fn) => nodeEvents.set(name, fn), removeEventListener: name => nodeEvents.delete(name) };
  const none = () => ({ dispose() {} });
  const editor = { model: session.getBuffer('primary'), selections: [range(1, 4), range(5, 8)], position: { lineNumber: 2, column: 1 },
    getModel() { return this.model; }, setModel(value) { this.model = value; }, getPosition() { return this.position; },
    setPosition(value) { this.position = value; this.selections = [{ startLineNumber: value.lineNumber, startColumn: value.column, endLineNumber: value.lineNumber, endColumn: value.column }]; },
    getSelections() { return this.selections; }, getSelection() { return this.selections[0]; },
    getRawOptions: () => ({ readOnly: rawReadonly }), getDomNode: () => node,
    getScrolledVisiblePosition: () => ({ top: 80, left: 20, height: 18 }),
    onDidChangeModel: none, onDidFocusEditorText: none, onDidChangeCursorSelection: none, onDidScrollChange: none, onDidLayoutChange: none,
    deltaDecorations: (_old, items) => { calls.push(['markers', items]); return items.map((_, index) => String(index)); },
    pushUndoStop() { this.model.pushStackElement(); }, executeEdits(source, edits) { calls.push(['edit', source]); this.model.pushEditOperations([], edits, () => null); return true; },
    focus() { calls.push(['focus']); split.onFocus('primary'); },
    getTargetAtClientPoint: () => ({ type: 6, position: { lineNumber: 2, column: 1 } }) };
  split.onReady('primary', editor);
  const secondary = { model: session.getBuffer('other'), getModel() { return this.model; }, setModel(value) { this.model = value; }, focus() {} };
  split.open('other'); split.onReady('secondary', secondary); split.onFocus('secondary');
  const controller = new MarkdownEditingController({ session, split: { controller: split }, getBlocked: () => blocked,
    onInspect: target => { calls.push(['inspect', target]); return true; }, loadRuntime });
  controller.connect();
  t.after(() => { controller.dispose(); split.dispose(); session.dispose(); });
  return { controller, session, split, editor, secondary, calls, nodeEvents,
    async ready() { await controller.runtimePromise; await settle(); },
    setBlocked: value => { blocked = value; }, setRawReadonly: value => { rawReadonly = value; },
    menu() { return controller.showContextMenu({ clientX: 90, clientY: 100, line: 2, column: 1 }); } };
}

test('Markdown primary context switches focus safely; multiple selections retain one undo and secondary remains untouched', async t => {
  const f = fixture(t); await f.ready(); const model = f.editor.model, before = model.getValue();
  assert.equal(f.controller.getSnapshot().selectionMenu, null);
  assert.equal(f.menu(), true); assert.equal(f.split.focusedRole, 'primary');
  assert.equal(f.controller.getSnapshot().menu.actions.some(action => action.id.startsWith('image.') || action.id === 'ai.humanize' || action.id === 'document.exportDocx'), false);
  assert.equal(f.controller.runAction('inline.bold'), true); assert.equal(model.getLineContent(2), '**one** **two**');
  assert.equal(f.session.getBuffer('primary'), model); assert.equal(f.secondary.model.getValue(), '# Other\nnext\n');
  await model.undo(); assert.equal(model.getValue(), before); await f.ready();
  assert.equal(f.menu(), true); assert.equal(f.controller.runAction('document.inspect'), true);
  const target = f.calls.find(([name]) => name === 'inspect')[1];
  assert.equal(target.documentId, 'primary'); assert.equal(target.editor, f.editor); assert.equal(target.source, before);
  assert.equal(f.nodeEvents.has('contextmenu'), true);
  let prevented = false; f.editor.getTargetAtClientPoint = () => ({ type: 2, position: { lineNumber: 2, column: 1 } });
  f.nodeEvents.get('contextmenu')({ preventDefault() { prevented = true; }, stopImmediatePropagation() {} }); assert.equal(prevented, false);
});

test('Markdown editing does not load parser for a manually plaintext md file and late parser work cannot own the previous primary', async t => {
  const pending = deferred(); let loads = 0; const sources = [];
  const f = fixture(t, { language: 'plaintext', loadRuntime: () => { loads++; return pending.promise; } });
  await settle(); assert.equal(loads, 0); assert.equal(isMarkdownEditingEntry(f.session.entries.get('primary')), false);
  f.editor.model.requestedLanguage = 'markdown'; f.controller.reconcile(); await settle(); assert.equal(loads, 1);
  f.session.activate('other'); f.editor.setModel(f.session.getBuffer('other')); f.controller.reconcile();
  const runtime = await loadMarkdownEditingRuntime();
  pending.resolve({ ...runtime, buildMarkdownIndex: source => { sources.push(source); return runtime.buildMarkdownIndex(source); } });
  await f.ready(); assert.deepEqual(sources, ['# Other\nnext\n']);
  assert.equal(f.controller.parsedTarget.documentId, 'other'); assert.equal(f.controller.parsedTarget.model, f.editor.getModel());
  f.controller.dispose(); assert.equal(f.nodeEvents.has('contextmenu'), false);
});

test('Markdown form submits through its own temporary editor lock but rejects changed source, selection, model, readonly and external busy', async t => {
  const accepted = fixture(t); await accepted.ready(); assert.equal(accepted.menu(), true);
  assert.equal(accepted.controller.runAction('link.insert'), true); accepted.setRawReadonly(true);
  assert.equal(accepted.controller.submitLink({ title: 'Saved', url: 'https://example.com' }), true);
  assert.ok(accepted.editor.model.getValue().includes('[Saved](https://example.com)')); assert.equal(accepted.controller.getSnapshot().linkDialog, null);
  for (const change of ['source', 'selection', 'model', 'readonly', 'busy']) {
    const f = fixture(t); await f.ready(); f.menu(); f.controller.runAction('link.insert');
    const initialModel = f.editor.model;
    if (change === 'source') editModel(initialModel, { startLineNumber: 2, startColumn: 8, endLineNumber: 2, endColumn: 8 }, '!');
    if (change === 'selection') f.editor.selections = [range(2, 4)];
    if (change === 'model') f.editor.model = f.secondary.model;
    if (change === 'readonly') f.session.entries.get('primary').metadata.readOnlyInEditor = true;
    if (change === 'busy') f.setBlocked(true);
    const body = initialModel.getValue();
    assert.equal(f.controller.submitLink({ title: 'Stale', url: 'https://example.com' }), false, change);
    assert.equal(initialModel.getValue(), body, change); assert.ok(f.controller.getSnapshot().linkDialog, change);
    assert.equal(f.controller.getSnapshot().error.localizationKey, 'app.markdown_editing_changed');
    f.controller.closeDialog(); assert.equal(f.controller.getSnapshot().linkDialog, null);
  }
});
