import test from 'node:test';
import assert from 'node:assert/strict';
import { installEditorSearchMenu } from './editorSearchMenu.js';
import { getLocalePreference, setLocale } from '../../i18n/localeStore.js';
import { annotationModel, editModel } from '../annotations/annotationTestSupport.js';
import { componentHarness, fixtureEditor } from '../editor/editorLifecycleTestSupport.js';
import * as lifecycle from '../editor/editorLifecycle.js';
import * as statistics from '../editor/statistics.js';

// Use the real Monaco text model/undo history and the installed addAction
// lifetime contract, without mounting a browser or starting the application.
function menuEditor(model = null) {
  const editor = fixtureEditor(), actions = new Map(), registrations = [], disposals = new Set();
  editor.setModel(model);
  editor.addAction = descriptor => {
    registrations.push(descriptor); actions.set(descriptor.id, descriptor);
    return { dispose() { if (actions.get(descriptor.id) === descriptor) actions.delete(descriptor.id); } };
  };
  editor.onDidDispose = callback => {
    disposals.add(callback); return { dispose: () => disposals.delete(callback) };
  };
  const dispose = editor.dispose.bind(editor);
  editor.dispose = () => { for (const callback of [...disposals]) callback(); dispose(); };
  return Object.assign(editor, { actions, registrations, currentMenu: () => [...actions.values()][0] });
}

test('each editor owns one search menu in a separate group after clipboard/select-all, without another accelerator', () => {
  const model = annotationModel('same word'), primary = menuEditor(model), secondary = menuEditor(model), calls = [];
  const first = installEditorSearchMenu(primary, id => calls.push(['primary', id]));
  const second = installEditorSearchMenu(secondary, id => calls.push(['secondary', id]));
  try {
    for (const editor of [primary, secondary]) {
      assert.equal(editor.actions.size, 1);
      const menu = editor.currentMenu();
      assert.ok(menu.contextMenuGroupId.localeCompare('9_cutcopypaste') > 0);
      assert.ok(menu.contextMenuGroupId.localeCompare('9_select') > 0);
      assert.equal(menu.keybindings, undefined);
    }
    secondary.currentMenu().run(); primary.currentMenu().run();
    assert.deepEqual(calls, [['secondary', 'find'], ['primary', 'find']]);
  } finally { first(); second(); model.dispose(); }
});

test('read-only text may open search, while absent/disposed models never dispatch an editor action', () => {
  const model = annotationModel('read only'), editor = menuEditor(model), calls = [];
  editor.updateOptions({ readOnly: true });
  const remove = installEditorSearchMenu(editor, id => calls.push(id));
  try {
    assert.ok(!editor.currentMenu().precondition.includes('editorReadonly'));
    editor.currentMenu().run();
    editor.setModel(null); editor.currentMenu().run();
    editor.setModel(model); model.dispose(); editor.currentMenu().run();
    assert.deepEqual(calls, ['find']);
  } finally { remove(); if (!model.isDisposed()) model.dispose(); }
});

test('uninstall rejects already captured menu callbacks and a reinstall dispatches only the current action', () => {
  const model = annotationModel('word'), editor = menuEditor(model), calls = [];
  const first = installEditorSearchMenu(editor, () => calls.push('old'));
  const stale = editor.currentMenu();
  first(); first();
  assert.equal(editor.actions.size, 0);
  const second = installEditorSearchMenu(editor, () => calls.push('current'));
  try {
    stale.run(); editor.currentMenu().run();
    assert.deepEqual(calls, ['current']);
    assert.equal(editor.actions.size, 1);
  } finally { second(); model.dispose(); }
});

test('language changes refresh only the menu label, preserve model/view/undo, and reject a stale language menu', async () => {
  const previous = getLocalePreference();
  setLocale('en');
  const model = annotationModel('one\ntwo'), editor = menuEditor(model), calls = [];
  const remove = installEditorSearchMenu(editor, id => calls.push(id));
  try {
    editor.setPosition({ lineNumber: 2, column: 2 }); editor.setScrollTop(60);
    editModel(model, { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, 'unsaved\n');
    const version = model.getAlternativeVersionId(), view = editor.saveViewState();
    const english = editor.currentMenu();
    assert.equal(english.label, 'Search / Replace');
    setLocale('zh-Hans');
    assert.equal(editor.currentMenu().label, '查找 / 替换');
    setLocale('ja');
    assert.equal(editor.currentMenu().label, '検索/置換');
    assert.equal(editor.actions.size, 1);
    english.run(); editor.currentMenu().run();
    assert.deepEqual(calls, ['find']);
    assert.equal(editor.getModel(), model);
    assert.equal(model.getAlternativeVersionId(), version);
    assert.deepEqual(editor.saveViewState(), view);
    await model.undo(); assert.equal(model.getValue(), 'one\ntwo');
    await model.redo(); assert.equal(model.getValue(), 'unsaved\none\ntwo');
    remove();
    const registrations = editor.registrations.length;
    setLocale('en');
    assert.equal(editor.registrations.length, registrations);
    assert.equal(editor.actions.size, 0);
  } finally { remove(); model.dispose(); setLocale(previous); }
});

test('external editor disposal releases the action and locale listener before later callbacks or language changes', () => {
  const previous = getLocalePreference();
  setLocale('en');
  const model = annotationModel('word'), editor = menuEditor(model), calls = [];
  const remove = installEditorSearchMenu(editor, id => calls.push(id));
  try {
    const stale = editor.currentMenu(), registrations = editor.registrations.length;
    editor.setModel(null); editor.dispose(); stale.run();
    setLocale('ja');
    assert.equal(editor.actions.size, 0);
    assert.equal(editor.registrations.length, registrations);
    assert.deepEqual(calls, []);
  } finally { remove(); model.dispose(); setLocale(previous); }
});

async function searchComponentHarness() {
  const instances = [], noop = () => {};
  const harness = await componentHarness('./MonacoEditor.jsx', {
    './runtime.js': { monaco: { editor: {
      create() { const editor = menuEditor(); instances.push(editor); return editor; }, setTheme: noop,
    } } },
    './models.js': { syncModelLanguage: noop },
    './performance.js': { isLargeModel: () => false, performanceOptions: () => ({}) },
    './editorShortcuts.js': { installEditorShortcuts: () => noop },
    './editorClipboard.js': { installEditorClipboard: () => noop },
    '../search/editorSearchMenu.js': { installEditorSearchMenu },
    './editorSelectionMenu.js': { installEditorSelectionMenu: () => noop },
    '../scripts/editorScriptMenu.js': { installEditorScriptMenu: () => noop },
    '../ai/editorAIMenu.js': { installEditorAIMenu: () => noop },
    '../textActions/textTransformMenu.js': { installTextTransformMenu: () => noop },
    '../../extensions.js': { contributions: () => [] },
    './columnSelection.js': { installColumnSelection: () => ({ options: () => ({}), dispose: noop }) },
    '../../i18n/zh-Hans.js': { t: key => key },
    './editorPreferences.js': { editorPreferenceOptions: () => ({}) },
    './statistics.js': statistics,
    '../themes/EditorThemeContext.jsx': { useEditorTheme: () => 'fixture-theme' },
    './logs/logLevelDecorations.js': { attachLogLevelDecorations: () => ({ refreshFileName: noop, dispose: noop }) },
    './fullwidthHighlight.js': { installFullwidthHighlight: () => ({ refresh: noop, dispose: noop }) },
    '../annotations/installAnnotations.js': { installAnnotations: () => noop },
    './editorLifecycle.js': lifecycle,
  });
  const render = props => harness.render(harness.exports.MonacoEditor,
    { name: 'word.txt', ending: 'LF', revision: 0, theme: 'light', editorPreferences: {}, ...props });
  return { ...harness, instances, render };
}

test('actual MonacoEditor menu uses the latest document/role callback and cleans up before editor disposal', async () => {
  const first = annotationModel('first'), second = annotationModel('second'), calls = [];
  const h = await searchComponentHarness();
  try {
    h.render({ model: first, onEditorAction: id => calls.push([id, 'first', 'primary']) });
    const editor = h.instances[0], menu = editor.currentMenu();
    menu.run();
    h.render({ model: second, onEditorAction: id => calls.push([id, 'second', 'secondary']) });
    menu.run();
    assert.equal(h.instances.length, 1);
    assert.equal(editor.getModel(), second);
    assert.deepEqual(calls, [['find', 'first', 'primary'], ['find', 'second', 'secondary']]);
    h.unmount(); menu.run();
    assert.equal(editor.disposed, true);
    assert.equal(editor.actions.size, 0);
    assert.equal(calls.length, 2);
  } finally { h.unmount(); first.dispose(); second.dispose(); }
});
