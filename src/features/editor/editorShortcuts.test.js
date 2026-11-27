import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { createMonacoBaseAPI } from 'monaco-editor/esm/vs/editor/common/services/editorBaseApi.js';
import { shortcutCases } from '../shortcuts/shortcutTestCases.js';

const monaco = createMonacoBaseAPI();
async function installer(path, name) {
  const code = (await transform(await readFile(new URL(path, import.meta.url), 'utf8'), { format: 'cjs' })).code;
  const module = { exports: {} };
  new vm.Script(code).runInContext(vm.createContext({ module, exports: module.exports,
    require: id => id === './runtime.js' ? { monaco } : { t: key => key } }));
  return module.exports[name];
}
const installEditing = await installer('./editorShortcuts.js', 'installEditorShortcuts');
const installClipboard = await installer('./editorClipboard.js', 'installEditorClipboard');

test('all eight editing and navigation keys plus three clipboard keys register the expected action exactly once', async () => {
  const installed = [], invoked = [], disposed = [], listeners = new Map();
  const editor = { addAction: action => { installed.push(action); return { dispose: () => disposed.push(action.id) }; }, hasTextFocus: () => true };
  const host = { addEventListener: (id, handler) => listeners.set(id, handler), removeEventListener: id => listeners.delete(id) };
  const cleanups = [installEditing(editor, id => invoked.push(id)), installClipboard(editor, host, id => invoked.push(id))];
  const ids = ['duplicate-line', 'delete-line', 'move-line-up', 'move-line-down', 'join-lines', 'comment',
    'goto-line', 'goto-symbol', 'cut', 'copy', 'paste'];
  assert.deepEqual(installed.map(action => action.id), ids.map(id => `notepad.${id}`));
  const keys = new Map();
  for (const id of ids) {
    const binding = shortcutCases.find(([command]) => command === id)[1].split('+');
    const key = binding.at(-1), keyCode = monaco.KeyCode[({ '/': 'Slash', Up: 'UpArrow', Down: 'DownArrow' })[key] ?? `Key${key}`];
    const expected = monaco.KeyMod.CtrlCmd | (binding.includes('Shift') ? monaco.KeyMod.Shift : 0) | keyCode;
    const action = installed.find(action => action.id === `notepad.${id}`);
    assert.ok(action.keybindings.includes(expected), id);
    for (const actual of action.keybindings) {
      assert.equal(keys.has(actual), false, `binding conflict ${id}/${keys.get(actual)}`); keys.set(actual, id);
    }
    assert.ok(action.precondition.includes('editorTextFocus'), id);
    assert.equal(action.precondition.includes('!editorReadonly'), id !== 'copy', id);
    await action.run(); assert.equal(invoked.at(-1), id);
  }
  assert.equal(invoked.length, ids.length);
  cleanups.forEach(cleanup => cleanup());
  assert.equal(disposed.length, ids.length); assert.equal(listeners.size, 0);
});

test('clipboard alternate keyboard bindings remain available', () => {
  const actions = [];
  const cleanup = installClipboard({ addAction: action => { actions.push(action); return { dispose() {} }; } },
    { addEventListener() {}, removeEventListener() {} }, () => {});
  try {
    assert.ok(actions[0].keybindings.includes(monaco.KeyMod.Shift | monaco.KeyCode.Delete));
    assert.ok(actions[1].keybindings.includes(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Insert));
    assert.ok(actions[2].keybindings.includes(monaco.KeyMod.Shift | monaco.KeyCode.Insert));
  } finally { cleanup(); }
});
