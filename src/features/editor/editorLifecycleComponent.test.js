import test from 'node:test';
import assert from 'node:assert/strict';
import { componentHarness, fixtureEditor } from './editorLifecycleTestSupport.js';
import * as lifecycle from './editorLifecycle.js';
import * as lifetime from './reactResourceLifetime.js';
import * as statistics from './statistics.js';
import { SplitEditors } from '../split/SplitEditors.js';
import { setup } from '../documents/documentTestSupport.js';
import { annotationModel, editModel } from '../annotations/annotationTestSupport.js';

async function editorHarness() {
  const instances = [], annotationEvents = [];
  const noop = () => {};
  const harness = await componentHarness('./MonacoEditor.jsx', {
    './runtime.js': { monaco: { editor: { create: () => { const editor = fixtureEditor(); instances.push(editor); return editor; }, setTheme: noop } } },
    './models.js': { syncModelLanguage: noop },
    './performance.js': { isLargeModel: () => false, performanceOptions: () => ({}) },
    './editorShortcuts.js': { installEditorShortcuts: () => noop },
    './editorClipboard.js': { installEditorClipboard: () => noop },
    './editorSelectionMenu.js': { installEditorSelectionMenu: () => noop },
    '../search/editorSearchMenu.js': { installEditorSearchMenu: () => noop },
    '../scripts/editorScriptMenu.js': { installEditorScriptMenu: () => noop },
    '../ai/editorAIMenu.js': { installEditorAIMenu: () => noop },
    '../textActions/textTransformMenu.js': { installTextTransformMenu: () => noop },
    '../../extensions.js': { contributions: () => [] },
    './columnSelection.js': { installColumnSelection: () => ({ options: () => ({}), dispose: noop }) },
    '../../i18n/zh-Hans.js': { t: (key) => key },
    './editorPreferences.js': { editorPreferenceOptions: () => ({}) },
    './statistics.js': statistics,
    '../themes/EditorThemeContext.jsx': { useEditorTheme: () => 'fixture-theme' },
    './logs/logLevelDecorations.js': { attachLogLevelDecorations: () => ({ refreshFileName: noop, dispose: noop }) },
    './fullwidthHighlight.js': { installFullwidthHighlight: () => ({ refresh: noop, dispose: noop }) },
    '../annotations/installAnnotations.js': { installAnnotations: (editor, store) => {
      annotationEvents.push(['install', store]);
      return () => { assert.equal(editor.disposed, false); annotationEvents.push(['remove', store]); editor.updateOptions({ glyphMargin: false }); };
    } },
    './editorLifecycle.js': lifecycle,
  });
  const render = (props, replay = false) => harness.render(harness.exports.MonacoEditor,
    { name: 'first.txt', ending: 'LF', revision: 0, theme: 'light', editorPreferences: {}, ...props }, replay);
  return { ...harness, render, instances, annotationEvents };
}

test('actual MonacoEditor registers only after model attachment; external content revision is not another ready event', async (t) => {
  const h = await editorHarness(), model = annotationModel('one\ntwo');
  t.after(() => { h.unmount(); model.dispose(); });
  const ready = [], totals = [];
  const onReady = (editor, previous) => {
    if (editor) assert.equal(editor.getModel(), model);
    ready.push([editor, previous]);
  };
  const props = { model, onReady, onStatistics: (value) => totals.push(value) };
  h.render(props);
  assert.equal(ready.length, 1);
  model.setValue('new disk\nsecond\nthird');
  h.render({ ...props, revision: 1 });
  assert.equal(ready.length, 1);
  assert.equal(h.instances.length, 1);
  assert.equal(totals.at(-1).lines, 3);
});

test('actual MonacoEditor callback rebinding and gutter-store changes retain the same live editor', async (t) => {
  const h = await editorHarness(), model = annotationModel('one\ntwo');
  t.after(() => { h.unmount(); model.dispose(); });
  const firstStore = {}, nextStore = {}, oldCalls = [], nextCalls = [];
  const oldReady = (...args) => oldCalls.push(args), nextReady = (...args) => nextCalls.push(args);
  h.render({ model, onReady: oldReady, annotationStore: firstStore });
  const instance = h.instances[0];
  h.render({ model, onReady: nextReady, annotationStore: nextStore });
  assert.equal(h.instances.length, 1);
  assert.equal(oldCalls[1][0], null);
  assert.equal(oldCalls[1][1], instance);
  assert.equal(nextCalls[0][0], instance);
  assert.deepEqual(h.annotationEvents, [['install', firstStore], ['remove', firstStore], ['install', nextStore]]);
});

test('actual MonacoEditor effect replay recreates the view, restores position and keeps real Monaco undo/model identity', async (t) => {
  const h = await editorHarness(), model = annotationModel('one\ntwo\nthree'), store = {};
  t.after(() => { h.unmount(); model.dispose(); });
  const ready = [], props = { model, annotationStore: store, onReady: (...args) => ready.push(args) };
  h.render(props);
  const previous = h.instances[0];
  previous.setPosition({ lineNumber: 2, column: 2 }); previous.setScrollTop(40);
  editModel(model, { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, 'unsaved\n');
  const version = model.getAlternativeVersionId();
  h.render(props, true);
  const current = h.instances[1];
  assert.equal(previous.disposed, true);
  assert.equal(current.getModel(), model);
  assert.equal(ready[1][0], null);
  assert.equal(ready[1][1], previous);
  assert.equal(ready[2][0], current);
  assert.deepEqual(current.saveViewState(), { position: { lineNumber: 2, column: 2 }, scrollTop: 40 });
  assert.equal(model.getAlternativeVersionId(), version);
  await model.undo();
  assert.equal(current.getModel().getValue(), 'one\ntwo\nthree');
  await model.redo();
  assert.equal(current.getModel().getValue(), 'unsaved\none\ntwo\nthree');
});

test('actual useSplitEditors keeps the same controller and secondary target when dependency checks are invalidated', async (t) => {
  const { session, id } = setup(); t.after(() => session.dispose());
  const second = session.newDocument(); session.activate(id);
  const h = await componentHarness('../split/useSplitEditors.js', {
    './SplitEditors.js': { SplitEditors }, '../editor/reactResourceLifetime.js': lifetime,
  });
  let split = h.render(h.exports.useSplitEditors, session);
  const primary = fixtureEditor(), secondary = fixtureEditor();
  primary.setModel(session.getBuffer(id)); split.onReady('primary', primary);
  split.open(second); secondary.setModel(session.getBuffer(second)); split.onReady('secondary', secondary); split.flushFocus();
  const primaryRef = split.primaryEditor, secondaryRef = split.secondaryEditor;
  split = h.render(h.exports.useSplitEditors, session, true);
  await Promise.resolve();
  assert.equal(split.primaryEditor, primaryRef);
  assert.equal(split.secondaryEditor, secondaryRef);
  assert.equal(split.secondaryId, second);
  assert.equal(split.resolveTarget().editor, secondary);
  assert.equal(session.beforeRemoveListeners.size, 1);
  h.unmount();
  await Promise.resolve();
  assert.equal(primaryRef.current, null);
  assert.equal(secondaryRef.current, null);
});
