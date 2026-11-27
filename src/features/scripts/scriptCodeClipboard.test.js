import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptCodeClipboard } from './scriptCodeClipboard.js';

const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
function fixture() {
  let text = 'draft text', version = 1, disposed = false, readOnly = false, current = true;
  let ranges = [{ startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 6 }];
  const events = new Map(), edits = [];
  const subscribe = event => callback => {
    events.set(event, callback); return { dispose: () => events.delete(event) };
  };
  const model = { isDisposed: () => disposed, getVersionId: () => version,
    getValueInRange: range => text.slice(range.startColumn - 1, range.endColumn - 1) };
  const editor = { getModel: () => model, getRawOptions: () => ({ readOnly }), getSelections: () => ranges,
    onDidChangeCursorSelection: subscribe('selection'), onDidBlurEditorText: subscribe('blur'),
    pushUndoStop() {}, executeEdits(_source, next) { edits.push(next); version++; } };
  return { editor, edits, events, isCurrent: () => current,
    changeText() { text = 'another draft'; version++; },
    moveCursor() { ranges = [{ startLineNumber: 1, startColumn: 2, endLineNumber: 1, endColumn: 5 }]; events.get('selection')?.(); },
    blur() { events.get('blur')?.(); }, makeReadOnly() { readOnly = true; },
    dispose() { disposed = true; current = false; }, detach() { current = false; } };
}

test('a late paste cannot edit a changed draft, moved cursor, blurred editor or detached/disposed model', async () => {
  for (const invalidate of ['changeText', 'moveCursor', 'blur', 'detach', 'dispose', 'makeReadOnly']) {
    const f = fixture(), pending = deferred();
    const operation = scriptCodeClipboard(f.editor, { readClipboardText: () => pending.promise }, 'paste', f.isCurrent);
    f[invalidate](); pending.resolve({ text: 'late clipboard text' });
    await assert.rejects(operation, failure => failure.code === 'clipboardTargetChanged');
    assert.equal(f.edits.length, 0, invalidate); assert.equal(f.events.size, 0, invalidate);
  }
});

test('cut waits for the native clipboard acknowledgement and never cuts a later draft', async () => {
  const f = fixture(), pending = deferred(), payloads = [];
  const operation = scriptCodeClipboard(f.editor, { writeClipboardText: payload => { payloads.push(payload); return pending.promise; } }, 'cut', f.isCurrent);
  assert.deepEqual(payloads, [{ text: 'draft' }]); assert.equal(f.edits.length, 0);
  f.changeText(); pending.resolve();
  await assert.rejects(operation, failure => failure.code === 'clipboardTargetChanged');
  assert.equal(f.edits.length, 0); assert.equal(f.events.size, 0);
});

test('readonly built-ins can copy but cannot cut or paste; failed acknowledgements never edit', async () => {
  const f = fixture(), payloads = []; f.makeReadOnly();
  const platform = { writeClipboardText: async payload => payloads.push(payload),
    readClipboardText: async () => { throw new Error('must not read'); } };
  assert.equal(await scriptCodeClipboard(f.editor, platform, 'copy', f.isCurrent), true);
  assert.deepEqual(payloads, [{ text: 'draft' }]);
  assert.equal(await scriptCodeClipboard(f.editor, platform, 'cut', f.isCurrent), false);
  assert.equal(await scriptCodeClipboard(f.editor, platform, 'paste', f.isCurrent), false);
  assert.equal(f.edits.length, 0); assert.equal(f.events.size, 0);
  const writable = fixture();
  await assert.rejects(scriptCodeClipboard(writable.editor, { writeClipboardText: async () => { throw new Error('denied'); } }, 'cut', writable.isCurrent));
  assert.equal(writable.edits.length, 0); assert.equal(writable.events.size, 0);
});

test('an acknowledged paste edits only the isolated captured draft selection', async () => {
  const f = fixture();
  assert.equal(await scriptCodeClipboard(f.editor, { readClipboardText: async () => ({ text: 'replacement' }) }, 'paste', f.isCurrent), true);
  assert.deepEqual(f.edits, [[{ range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 6 },
    text: 'replacement', forceMoveMarkers: true }]]);
  assert.equal(f.events.size, 0);
});
