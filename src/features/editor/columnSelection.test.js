import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { columnSelectionOptions, installColumnSelection } from './columnSelection.js';

function eventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, callback, capture) {
      assert.equal(capture, true);
      const callbacks = listeners.get(type) ?? new Set();
      callbacks.add(callback);
      listeners.set(type, callbacks);
    },
    removeEventListener(type, callback, capture) {
      assert.equal(capture, true);
      listeners.get(type)?.delete(callback);
    },
    emit(type, event = {}) { for (const callback of listeners.get(type) ?? []) callback(event); },
    count() { return [...listeners.values()].reduce((sum, callbacks) => sum + callbacks.size, 0); },
  };
}

function fixture(persistentValue = false, sharedEnvironment) {
  const window = sharedEnvironment?.window ?? eventTarget();
  const owner = sharedEnvironment?.owner ?? { ...eventTarget(), defaultView: window };
  const host = { ...eventTarget(), ownerDocument: owner };
  const editor = { raw: columnSelectionOptions(persistentValue), updateOptions(options) { Object.assign(this.raw, options); } };
  let persistent = persistentValue;
  const mode = installColumnSelection(editor, host, () => persistent);
  return { window, owner, host, editor, mode, preference(value) {
    persistent = value;
    // This is the same option group returned to MonacoEditor's preference update.
    editor.updateOptions(mode.options());
  } };
}

// Execute the installed Monaco's real dispatch rules without loading its browser
// runtime. These are option/event regressions, not a real mouse-drag acceptance.
function nativeMouseDispatch(raw, isMacintosh, data) {
  const base = new URL('../../../node_modules/monaco-editor/esm/vs/', import.meta.url);
  const optionsSource = fs.readFileSync(new URL('editor/common/config/editorOptions.js', base), 'utf8');
  const converter = optionsSource.match(/function _multiCursorModifierFromString\([^]*?\n\}/)[0];
  const source = fs.readFileSync(new URL('editor/browser/view/viewController.js', base), 'utf8')
    .replace(/^import .*;$/gm, '').replace('export class ViewController', 'class ViewController');
  const calls = [];
  const sandbox = { platform: { isMacintosh, isLinux: false },
    Position: class Position { constructor(lineNumber, column) { Object.assign(this, { lineNumber, column }); } },
    CoreNavigationCommands: new Proxy({}, { get: (_, command) => ({ runCoreEditorCommand: (_, args) => calls.push({ command, args }) }) }),
  };
  vm.runInNewContext(`${converter}\n${source}\nglobalThis.ViewController = ViewController; globalThis.convertModifier = _multiCursorModifierFromString;`, sandbox);
  const options = { get(id) {
    if (id === 28) return raw.columnSelection;
    if (id === 86) return sandbox.convertModifier(raw.multiCursorModifier);
    return false;
  } };
  const viewModel = { getLineMinColumn: () => 1, coordinatesConverter: { convertViewPositionToModelPosition: (position) => position } };
  const controller = new sandbox.ViewController({ options }, viewModel, {}, {});
  controller.dispatchMouse({ middleButton: false, startedOnLineNumbers: false, mouseDownCount: 1,
    shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, inSelectionMode: true,
    position: { lineNumber: 3, column: 6 }, mouseColumn: 6, ...data });
  return { calls, modifier: sandbox.convertModifier(raw.multiCursorModifier) };
}

for (const [platform, isMacintosh] of [['Windows/Linux', false], ['macOS development', true]]) {
  test(`${platform}: Alt dragging without Shift reaches Monaco ColumnSelect and release restores normal selection`, () => {
    const current = fixture();
    current.host.emit('pointerdown', { button: 0, altKey: true });
    current.host.emit('mousedown', { button: 0, altKey: true });
    const drag = nativeMouseDispatch(current.editor.raw, isMacintosh, { altKey: true });
    assert.equal(drag.modifier, isMacintosh ? 'metaKey' : 'ctrlKey');
    assert.deepEqual(drag.calls.map(({ command }) => command), ['ColumnSelect']);
    current.window.emit('pointerup');
    current.window.emit('mouseup');
    assert.deepEqual(current.editor.raw, { columnSelection: false, multiCursorModifier: 'alt' });
    const regular = nativeMouseDispatch(current.editor.raw, isMacintosh, {});
    assert.deepEqual(regular.calls.map(({ command }) => command), ['MoveToSelect']);
    current.mode.dispose();
  });

  test(`${platform}: persistent column mode survives release and uses the platform's multiple-cursor modifier`, () => {
    const current = fixture(true);
    current.host.emit('pointerdown', { button: 0, altKey: false });
    const drag = nativeMouseDispatch(current.editor.raw, isMacintosh, {});
    assert.deepEqual(drag.calls.map(({ command }) => command), ['ColumnSelect']);
    current.window.emit('pointerup');
    assert.deepEqual(current.editor.raw, { columnSelection: true, multiCursorModifier: 'ctrlCmd' });
    const addCursor = nativeMouseDispatch(current.editor.raw, isMacintosh,
      { inSelectionMode: false, ctrlKey: !isMacintosh, metaKey: isMacintosh });
    assert.deepEqual(addCursor.calls.map(({ command }) => command), ['CreateCursor']);
    current.mode.dispose();
  });
}

test('current Monaco confirms the old Alt modifier takes last-cursor movement before columnSelection', () => {
  const old = nativeMouseDispatch({ columnSelection: true, multiCursorModifier: 'alt' }, false, { altKey: true });
  assert.deepEqual(old.calls.map(({ command }) => command), ['LastCursorMoveToSelect']);
});

test('pressing Alt after mouse down enables column mode until button release, matching main', () => {
  const current = fixture();
  current.host.emit('pointerdown', { button: 0, altKey: false });
  current.window.emit('pointermove', { buttons: 1, altKey: true });
  assert.deepEqual(current.editor.raw, columnSelectionOptions(true));
  current.window.emit('pointermove', { buttons: 1, altKey: false });
  assert.equal(current.mode.get(), true);
  current.window.emit('mousemove', { buttons: 0, altKey: false });
  assert.deepEqual(current.editor.raw, columnSelectionOptions(false));
  current.mode.dispose();
});

test('cancel, blur and visibility changes restore both options without changing the persistent preference', () => {
  for (const [target, event] of [['window', 'pointercancel'], ['window', 'blur'], ['owner', 'visibilitychange']]) {
    for (const persistent of [false, true]) {
      const current = fixture(persistent);
      current.host.emit('pointerdown', { button: 0, altKey: true });
      current[target].emit(event);
      assert.deepEqual(current.editor.raw, columnSelectionOptions(persistent));
      current.mode.dispose();
    }
  }
});

test('toolbar preference changes keep the modifier consistent during and after an Alt gesture', () => {
  const current = fixture();
  current.preference(true);
  assert.deepEqual(current.editor.raw, columnSelectionOptions(true));
  current.host.emit('pointerdown', { button: 0, altKey: true });
  current.preference(false);
  assert.deepEqual(current.editor.raw, columnSelectionOptions(true));
  current.window.emit('pointerup');
  assert.deepEqual(current.editor.raw, columnSelectionOptions(false));
  current.mode.dispose();
});

test('two editors in one window receive release cleanup without sharing the persistent preference', () => {
  const primary = fixture();
  const primaryListeners = primary.host.count() + primary.window.count() + primary.owner.count();
  const secondary = fixture(false, primary);
  secondary.host.emit('pointerdown', { button: 0, altKey: true });
  assert.equal(primary.mode.get(), false);
  assert.equal(secondary.mode.get(), true);
  secondary.window.emit('pointermove', { buttons: 1, altKey: true });
  secondary.window.emit('pointerup');
  assert.equal(primary.mode.get(), false);
  assert.equal(secondary.mode.get(), false);
  secondary.mode.dispose();
  assert.equal(secondary.host.count(), 0);
  assert.equal(primary.host.count() + primary.window.count() + primary.owner.count(), primaryListeners);
  assert.equal(secondary.editor.isColumnSelectionMode, undefined);
  primary.preference(true);
  assert.deepEqual(primary.editor.raw, columnSelectionOptions(true));
  primary.mode.dispose();
  assert.equal(primary.host.count() + primary.window.count() + primary.owner.count(), 0);
});
