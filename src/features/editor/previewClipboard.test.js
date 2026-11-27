import test from 'node:test';
import assert from 'node:assert/strict';
import { copyPreviewSelection } from './previewClipboard.js';

const selection = (line, start, end = start) => ({ startLineNumber: line, startColumn: start,
  endLineNumber: line, endColumn: end });

function fixture(lines = ['alpha', 'beta', 'gamma'], selections = [selection(1, 1, 6)]) {
  const state = { version: 1, disposed: false, lines, selections, writes: [], column: false };
  const model = {
    isDisposed: () => state.disposed, getVersionId: () => state.version,
    getLineCount: () => state.lines.length, getLineMaxColumn: (line) => (state.lines[line - 1] ?? '').length + 1,
    getValueInRange: (range) => (state.lines[range.startLineNumber - 1] ?? '')
      .slice(range.startColumn - 1, range.endColumn - 1),
  };
  state.editorModel = model;
  const forbidden = () => { throw Error('Preview copy must not edit, focus or publish'); };
  const editor = { getModel: () => state.editorModel, getSelections: () => state.selections,
    isColumnSelectionMode: () => state.column, focus: forbidden, executeEdits: forbidden,
    pushUndoStop: forbidden, publish: forbidden };
  const platform = { async writeClipboardText(payload) { state.writes.push(payload); } };
  return { state, model, editor, platform, copy: () => copyPreviewSelection(editor, platform) };
}

test('comparison copying uses only selected text and does not alter read-only model or focus', async () => {
  const f = fixture();
  assert.equal(await f.copy(), true);
  assert.deepEqual(f.state.writes, [{ text: 'alpha' }]);
  assert.equal(f.state.version, 1);
  assert.deepEqual(f.state.lines, ['alpha', 'beta', 'gamma']);
});

test('comparison copying empty cursors or no selections leaves the clipboard alone', async () => {
  for (const selections of [[], [selection(1, 1)], [selection(1, 1), selection(2, 1)]]) {
    const f = fixture(undefined, selections);
    assert.equal(await f.copy(), true);
    assert.deepEqual(f.state.writes, []);
  }
});

test('ordinary comparison multiselections keep selection order and omit empty cursors', async () => {
  const f = fixture(undefined, [selection(3, 1, 6), selection(2, 1), selection(1, 1, 6)]);
  await f.copy();
  assert.deepEqual(f.state.writes, [{ text: 'gamma\nalpha' }]);
});

test('comparison column copying preserves all clipped blank rows and the block marker', async () => {
  const f = fixture(['abcdef  ', 'a', '', 'uvwxyz '],
    [selection(4, 4, 8), selection(3, 1), selection(2, 2), selection(1, 4, 9)]);
  f.state.column = true;
  await f.copy();
  assert.deepEqual(f.state.writes, [{ text: 'def  \n\n\nxyz ', columnBlockLineCount: 4 }]);
});

test('unavailable comparison models do not write to the clipboard', async () => {
  for (const change of [(f) => { f.state.disposed = true; }, (f) => { f.state.editorModel = null; }]) {
    const f = fixture();
    change(f);
    await assert.rejects(f.copy(), { code: 'editorUnavailable' });
    assert.deepEqual(f.state.writes, []);
  }
});

test('clipboard write failure preserves the original error without editing the comparison', async () => {
  const f = fixture();
  const error = { code: 'clipboardWrite' };
  f.platform.writeClipboardText = async () => { throw error; };
  await assert.rejects(f.copy(), (actual) => actual === error);
  assert.equal(f.state.version, 1);
  assert.deepEqual(f.state.lines, ['alpha', 'beta', 'gamma']);
});

test('changing preview model or selection during a native write never changes or focuses either model', async () => {
  const f = fixture();
  let resolve;
  f.platform.writeClipboardText = async (payload) => {
    f.state.writes.push(payload);
    await new Promise((yes) => { resolve = yes; });
  };
  const copy = f.copy();
  f.state.editorModel = {};
  f.state.selections[0].endColumn = 2;
  f.state.version += 1;
  resolve();
  assert.equal(await copy, true);
  assert.deepEqual(f.state.writes, [{ text: 'alpha' }]);
  assert.deepEqual(f.state.lines, ['alpha', 'beta', 'gamma']);
});

test('comparison copy refuses a model that changes while constructing the copied selection', async () => {
  const f = fixture();
  f.model.getValueInRange = () => { f.state.version += 1; return 'alpha'; };
  await assert.rejects(f.copy(), { code: 'clipboardTargetChanged' });
  assert.deepEqual(f.state.writes, []);
});
