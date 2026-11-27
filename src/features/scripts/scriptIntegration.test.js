import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptEditorTarget } from './scriptEditorTarget.js';
import { runScriptCodeCommand, scriptCloseSurface } from './scriptCodeCommands.js';
import { installEditorScriptMenu } from './editorScriptMenu.js';

test('script targets preserve the captured pane even when text focus changes or both panes show one model', () => {
  const a = {}, b = {}, primary = {}, secondary = {};
  const session = { activeId: 'a', entries: new Map([['a', { buffer: a }], ['b', { buffer: b }]]) };
  let secondaryId = 'b';
  const split = { primaryEditor: { current: primary }, secondaryEditor: { current: secondary },
    controller: { getSnapshot: () => ({ secondaryId, focusedRole: 'secondary' }) } };
  assert.deepEqual(scriptEditorTarget(session, split), { documentId: 'a', model: a, editor: primary, role: 'primary' });
  assert.deepEqual(scriptEditorTarget(session, split, 'secondary'), { documentId: 'b', model: b, editor: secondary, role: 'secondary' });
  secondaryId = 'a';
  assert.equal(scriptEditorTarget(session, split, 'secondary').editor, secondary);
  session.activeId = 'b';
  assert.equal(scriptEditorTarget(session, split).model, b);
});

test('native code editing and find commands go to the focused code host without a body target', async () => {
  const calls = [];
  const host = { scriptCodeCommand: async id => calls.push(id) };
  const element = { closest: selector => selector === '[data-script-code-editor]' ? host : null };
  for (const id of ['undo', 'redo', 'select-all', 'cut', 'copy', 'paste', 'find', 'replace']) {
    assert.equal(await runScriptCodeCommand(id, element), true);
  }
  assert.deepEqual(calls, ['undo', 'redo', 'select-all', 'cut', 'copy', 'paste', 'find', 'replace']);
  assert.equal(await runScriptCodeCommand('save', element), false);
  assert.equal(await runScriptCodeCommand('undo', { closest: () => null }), false);
  const report = { closest: selector => selector === '.script-report-panel' ? {} : null, select: () => calls.push('report-select') };
  assert.equal(await runScriptCodeCommand('undo', report), true);
  assert.equal(await runScriptCodeCommand('select-all', report), true);
  assert.equal(calls.at(-1), 'report-select');
  assert.equal(scriptCloseSurface({ closest: selector => selector === '.script-panel' ? host : null }), 'panel');
  assert.equal(scriptCloseSurface(report), 'report');
  assert.equal(scriptCloseSurface({ closest: () => null }), null);
});

test('selection script action owns its editor and stops accepting invocations after release', async () => {
  const calls = [], handles = [];
  let model = { isDisposed: () => false };
  const editor = { getModel: () => model,
    addAction: descriptor => { handles.push(descriptor); return { dispose() {} }; },
    onDidDispose: () => ({ dispose() {} }) };
  const release = installEditorScriptMenu(editor, id => calls.push(id));
  const action = handles[0];
  assert.equal(action.precondition, 'editorTextFocus');
  await action.run();
  assert.deepEqual(calls, ['script-selection']);
  model = null; await action.run(); assert.equal(calls.length, 1);
  model = { isDisposed: () => false }; release(); await action.run();
  assert.equal(calls.length, 1);
});
