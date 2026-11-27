import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { installEditorSelectionMenu } from './editorSelectionMenu.js';
import { getLocalePreference, setLocale } from '../../i18n/localeStore.js';
import { annotationModel, editModel } from '../annotations/annotationTestSupport.js';
import { componentHarness, fixtureEditor } from './editorLifecycleTestSupport.js';
import * as lifecycle from './editorLifecycle.js';
import * as statistics from './statistics.js';
import { CursorMoveCommands } from '../../../node_modules/monaco-editor/esm/vs/editor/common/cursor/cursorMoveCommands.js';

// Execute the installed 0.54 SelectAll implementation, including its actual
// CursorMoveCommands and real text-model undo. Isolate only this class because
// importing all browser coreCommands into Node also loads browser CSS modules.
const coreSource = await readFile(new URL('../../../node_modules/monaco-editor/esm/vs/editor/browser/coreCommands.js', import.meta.url), 'utf8');
const start = coreSource.indexOf('CoreNavigationCommands.SelectAll = new class');
const end = coreSource.indexOf('CoreNavigationCommands.SetSelection =', start);
assert.ok(start >= 0 && end > start, 'installed Monaco must expose its known SelectAll command');
const selectAll = vm.runInNewContext(`${coreSource.slice(start, end)}\nCoreNavigationCommands.SelectAll`, {
  CoreNavigationCommands: {}, SelectAllCommand: {}, CursorMoveCommands,
  EditorOrNativeTextInputCommand: class {},
});

function menuEditor(model = null) {
  const editor = fixtureEditor(), actions = new Map(), registrations = [], disposals = new Set(), commands = [];
  let selection = null;
  editor.setModel(model);
  editor.getSelection = () => selection;
  editor.addAction = descriptor => {
    registrations.push(descriptor); actions.set(descriptor.id, descriptor);
    return { dispose() { if (actions.get(descriptor.id) === descriptor) actions.delete(descriptor.id); } };
  };
  editor.onDidDispose = callback => {
    disposals.add(callback); return { dispose: () => disposals.delete(callback) };
  };
  editor._getViewModel = () => editor.getModel() ? {
    model: editor.getModel(), getPrimaryCursorState: () => null,
    setCursorStates(_source, _reason, states) { selection = states[0].modelState.selection; },
  } : null;
  editor.trigger = (source, id, payload) => {
    assert.equal(id, 'editor.action.selectAll'); assert.equal(payload, null);
    commands.push({ source, id }); selectAll.runEditorCommand(null, editor, { source });
  };
  const dispose = editor.dispose.bind(editor);
  editor.dispose = () => { for (const callback of [...disposals]) callback(); dispose(); };
  return Object.assign(editor, { actions, registrations, commands, menu: () => [...actions.values()][0] });
}

const selectedRange = editor => {
  const range = editor.getSelection();
  return range && [range.startLineNumber, range.startColumn, range.endLineNumber, range.endColumn];
};

test('right-click select-all invokes Monaco only for its owning pane, including read-only text and empty documents', () => {
  const first = annotationModel('one\r\ntwo'), second = annotationModel(''), primary = menuEditor(first), secondary = menuEditor(second);
  primary.updateOptions({ readOnly: true });
  const removePrimary = installEditorSelectionMenu(primary), removeSecondary = installEditorSelectionMenu(secondary);
  try {
    const menu = primary.menu();
    assert.equal(primary.actions.size, 1); assert.equal(secondary.actions.size, 1);
    assert.equal(menu.keybindings, undefined);
    assert.ok(!menu.precondition.includes('editorReadonly'));
    assert.ok(menu.contextMenuGroupId.localeCompare('9_cutcopypaste') > 0);
    assert.ok(menu.contextMenuGroupId.localeCompare('9_select_search') < 0);
    primary.menu().run();
    assert.deepEqual(selectedRange(primary), [1, 1, 2, 4]);
    assert.equal(secondary.commands.length, 0); assert.equal(secondary.getSelection(), null);
    secondary.menu().run();
    assert.deepEqual(selectedRange(secondary), [1, 1, 1, 1]);
    assert.equal(primary.commands.length, 1);
    assert.equal(primary.getModel(), first); assert.equal(secondary.getModel(), second);
    assert.equal(first.getValue(), 'one\r\ntwo'); assert.equal(second.getValue(), '');
  } finally { removePrimary(); removeSecondary(); first.dispose(); second.dispose(); }
});

test('language refresh keeps the real model, text, view and undo history and rejects the old menu callback', async () => {
  const previous = getLocalePreference(); setLocale('en');
  const model = annotationModel('one\ntwo'), editor = menuEditor(model), remove = installEditorSelectionMenu(editor);
  try {
    editModel(model, { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, 'unsaved\n');
    editor.setPosition({ lineNumber: 2, column: 2 }); editor.setScrollTop(40);
    const version = model.getAlternativeVersionId(), view = editor.saveViewState(), old = editor.menu();
    assert.equal(old.label, 'Select All');
    setLocale('zh-Hans'); assert.equal(editor.menu().label, '全选');
    old.run(); assert.equal(editor.commands.length, 0);
    editor.menu().run(); assert.deepEqual(selectedRange(editor), [1, 1, 3, 4]);
    assert.equal(editor.actions.size, 1); assert.equal(editor.getModel(), model);
    assert.equal(model.getAlternativeVersionId(), version); assert.equal(model.getValue(), 'unsaved\none\ntwo');
    assert.deepEqual(editor.saveViewState(), view);
    await model.undo(); assert.equal(model.getValue(), 'one\ntwo');
    await model.redo(); assert.equal(model.getValue(), 'unsaved\none\ntwo');
  } finally { remove(); model.dispose(); setLocale(previous); }
});

test('absent or disposed models cannot focus or select an editor', () => {
  const model = annotationModel('word'), editor = menuEditor(), remove = installEditorSelectionMenu(editor);
  try {
    editor.menu().run(); editor.setModel(model); model.dispose(); editor.menu().run();
    assert.equal(editor.focuses, 0); assert.equal(editor.commands.length, 0);
  } finally { remove(); if (!model.isDisposed()) model.dispose(); }
});

test('focus handlers that switch the model, switch away and back, dispose it, or unmount prevent a command on a different target', () => {
  for (const change of ['model', 'model-roundtrip', 'dispose-model', 'unmount']) {
    const first = annotationModel('first'), second = annotationModel('second'), editor = menuEditor(first);
    const remove = installEditorSelectionMenu(editor), menu = editor.menu();
    editor.focus = () => {
      if (change === 'model') editor.setModel(second);
      if (change === 'model-roundtrip') { editor.setModel(second); editor.setModel(first); }
      if (change === 'dispose-model') first.dispose();
      if (change === 'unmount') remove();
    };
    try { menu.run(); assert.equal(editor.commands.length, 0, change); }
    finally { remove(); if (!first.isDisposed()) first.dispose(); second.dispose(); }
  }
});

test('cleanup and external disposal release the action and locale listener and reject captured callbacks', () => {
  const previous = getLocalePreference(); setLocale('en');
  for (const external of [false, true]) {
    const model = annotationModel('word'), editor = menuEditor(model), remove = installEditorSelectionMenu(editor);
    try {
      const stale = editor.menu(), registrations = editor.registrations.length;
      if (external) { editor.setModel(null); editor.dispose(); } else remove();
      remove(); stale.run(); setLocale('ja');
      assert.equal(editor.actions.size, 0); assert.equal(editor.commands.length, 0);
      assert.equal(editor.registrations.length, registrations);
    } finally { remove(); model.dispose(); setLocale('en'); }
  }
  setLocale(previous);
});

async function selectionComponentHarness() {
  const instances = [], noop = () => {};
  const harness = await componentHarness('./MonacoEditor.jsx', {
    './runtime.js': { monaco: { editor: { create() { const editor = menuEditor(); instances.push(editor); return editor; }, setTheme: noop } } },
    './models.js': { syncModelLanguage: noop },
    './performance.js': { isLargeModel: () => false, performanceOptions: () => ({}) },
    './editorShortcuts.js': { installEditorShortcuts: () => noop },
    './editorClipboard.js': { installEditorClipboard: () => noop },
    './editorSelectionMenu.js': { installEditorSelectionMenu },
    '../search/editorSearchMenu.js': { installEditorSearchMenu: () => noop },
    '../scripts/editorScriptMenu.js': { installEditorScriptMenu: () => noop },
    '../ai/editorAIMenu.js': { installEditorAIMenu: () => noop },
    '../textActions/textTransformMenu.js': { installTextTransformMenu: () => noop },
    '../../extensions.js': { contributions: () => [] },
    './columnSelection.js': { installColumnSelection: () => ({ options: () => ({}), dispose: noop }) },
    '../../i18n/zh-Hans.js': { t: key => key },
    './editorPreferences.js': { editorPreferenceOptions: () => ({}) }, './statistics.js': statistics,
    '../themes/EditorThemeContext.jsx': { useEditorTheme: () => 'fixture-theme' },
    './logs/logLevelDecorations.js': { attachLogLevelDecorations: () => ({ refreshFileName: noop, dispose: noop }) },
    './fullwidthHighlight.js': { installFullwidthHighlight: () => ({ refresh: noop, dispose: noop }) },
    '../annotations/installAnnotations.js': { installAnnotations: () => noop }, './editorLifecycle.js': lifecycle,
  });
  return { ...harness, instances, render: props => harness.render(harness.exports.MonacoEditor,
    { name: 'word.txt', ending: 'LF', revision: 0, theme: 'light', editorPreferences: {}, ...props }) };
}

test('actual MonacoEditor installs one action, retains it across model changes and releases it before disposing its view', async () => {
  const first = annotationModel('first'), second = annotationModel('second\nline'), h = await selectionComponentHarness();
  try {
    h.render({ model: first, readOnly: true }); const editor = h.instances[0], menu = editor.menu();
    menu.run(); assert.deepEqual(selectedRange(editor), [1, 1, 1, 6]);
    h.render({ model: second, readOnly: false }); menu.run();
    assert.equal(h.instances.length, 1); assert.equal(editor.actions.size, 1);
    assert.equal(editor.getModel(), second); assert.deepEqual(selectedRange(editor), [1, 1, 2, 5]);
    h.unmount(); menu.run();
    assert.equal(editor.disposed, true); assert.equal(editor.actions.size, 0); assert.equal(editor.commands.length, 2);
  } finally { h.unmount(); first.dispose(); second.dispose(); }
});
