import test from 'node:test';
import assert from 'node:assert/strict';
import { snippetInsertion } from './snippetInsertion.js';
import { DocumentSession } from '../documents/DocumentSession.js';
import { documentText } from '../documents/formatOperations.js';
import { attachBufferFormatting } from '../editor/bufferFormatting.js';
import { normalizedModel } from '../documents/undoableModelTestSupport.js';

const range = (line, start, end = start) => ({ startLineNumber: line, startColumn: start, endLineNumber: line, endColumn: end });

function fixture(text, { selections = [range(1, 1)], readOnly = false, readOnlyInEditor = false } = {}) {
  const writes = [];
  const session = new DocumentSession({ createBuffer: file => attachBufferFormatting(normalizedModel(file.text), file),
    platform: { saveDocument: async request => { writes.push(request); return { id: request.id, name: 'generated.txt',
      path: '/generated.txt', encoding: request.encoding, bom: false, version: 'saved' }; },
    listRecentDocuments: async () => ({ documents: [], warning: null }) } });
  const primaryId = session.add({ id: 'generated-primary', name: 'primary.txt', text: 'primary stays' });
  const id = session.add({ id: 'generated-secondary', name: 'generated.txt', text, readOnly, readOnlyInEditor });
  session.activate(primaryId);
  const model = session.getBuffer(id);
  let currentModel = model;
  const editor = { focused: false, calls: 0, stops: 0,
    getModel: () => currentModel, replaceModel: value => { currentModel = value; },
    getSelections: () => selections, getRawOptions: () => ({ readOnly: readOnlyInEditor }),
    hasTextFocus() { return this.focused; }, focus() { this.focused = true; },
    pushUndoStop() { this.stops++; model.pushStackElement(); },
    executeEdits(_source, edits) {
      this.calls++;
      // Monaco applies ranges against the same original text, rather than
      // interpreting later ranges after an earlier multiline insertion.
      const descending = [...edits].sort((a, b) => b.range.startLineNumber - a.range.startLineNumber
        || b.range.startColumn - a.range.startColumn);
      model.pushEditOperations([], descending, () => null);
      return true;
    },
  };
  const target = { documentId: id, model, editor, role: 'secondary' };
  return { session, id, primaryId, entry: session.entries.get(id), model, editor, target, writes };
}

test('secondary replacement updates only its model and forms one undo operation', () => {
  const f = fixture('aa\nbb\ncc', { selections: [range(1, 1, 3), range(2, 1, 3), range(3, 1, 3)] });
  snippetInsertion({ session: f.session, target: f.target, content: 'X\nY${cursor}' });
  assert.equal(documentText(f.entry), 'X\nY\nX\nY\nX\nY');
  assert.equal(f.session.getBuffer(f.primaryId).getValue(), 'primary stays');
  assert.equal(f.session.activeId, f.primaryId);
  assert.equal(f.entry.metadata.dirty, true);
  assert.equal(f.editor.stops, 2);
  assert.equal(f.model.undo(), true);
  assert.equal(documentText(f.entry), 'aa\nbb\ncc');
  assert.equal(f.entry.metadata.dirty, false);
  assert.equal(f.model.undo(), false);
  assert.equal(f.model.redo(), true);
  assert.equal(documentText(f.entry), 'X\nY\nX\nY\nX\nY');
  f.session.dispose();
});

test('all column cursors receive the entire multiline snippet instead of clipboard row distribution', () => {
  const f = fixture('aa\nbb', { selections: [range(1, 2), range(2, 2)] });
  snippetInsertion({ session: f.session, target: f.target, content: 'X\nY' });
  assert.equal(documentText(f.entry), 'aX\nYa\nbX\nYb');
  assert.equal(f.model.undo(), true);
  assert.equal(documentText(f.entry), 'aa\nbb');
  f.session.dispose();
});

test('empty text and cursor-only text only focus and never erase the selected text', () => {
  for (const content of ['', '${cursor}']) {
    const f = fixture('selected', { selections: [range(1, 1, 9)] });
    snippetInsertion({ session: f.session, target: f.target, content });
    assert.equal(documentText(f.entry), 'selected');
    assert.equal(f.entry.metadata.dirty, false);
    assert.equal(f.editor.calls, 0);
    assert.equal(f.editor.stops, 0);
    assert.equal(f.editor.focused, true);
    f.session.dispose();
  }
});

test('disk read-only text remains editable and preserves CRLF through serialization, undo, redo and Save As', async () => {
  const f = fixture('甲\r\n乙', { selections: [range(2, 2)], readOnly: true });
  snippetInsertion({ session: f.session, target: f.target, content: '\n中🙂\n${date}', now: new Date(2032, 0, 9) });
  const expected = '甲\r\n乙\r\n中🙂\r\n2032-01-09';
  assert.equal(documentText(f.entry), expected);
  assert.equal(f.writes.length, 0);
  assert.equal(f.model.undo(), true);
  assert.equal(documentText(f.entry), '甲\r\n乙');
  assert.equal(f.model.redo(), true);
  assert.equal(documentText(f.entry), expected);
  assert.equal(await f.session.save(f.id, { saveAs: true }), true);
  assert.equal(f.writes[0].text, expected);
  f.session.dispose();
});

test('closed, switched or replaced models reject captured targets without any edit', () => {
  for (const invalidate of [f => f.session.entries.delete(f.id), f => f.editor.replaceModel(f.session.getBuffer(f.primaryId)),
    f => { f.entry.buffer = f.session.getBuffer(f.primaryId); }, f => { f.target.model = f.session.getBuffer(f.primaryId); },
    f => { f.session.restoring = true; }, f => { f.session.disposed = true; }]) {
    const f = fixture('unchanged');
    invalidate(f);
    assert.throws(() => snippetInsertion({ session: f.session, target: f.target, content: 'bad' }), error => error.code === 'editorUnavailable');
    assert.equal(f.model.getValue(), 'unchanged');
    assert.equal(f.editor.calls, 0);
    f.session.disposed = false;
    f.session.dispose();
  }
});

test('preview read-only and save/disk-read activity reject insertion but disk permissions alone do not', () => {
  for (const block of [f => { f.entry.metadata.readOnlyInEditor = true; }, f => { f.entry.metadata.saving = true; },
    f => f.session.saves.set(f.id, {}), f => f.session.diskReads.add(f.id)]) {
    const f = fixture('unchanged');
    block(f);
    assert.throws(() => snippetInsertion({ session: f.session, target: f.target, content: 'bad' }), error => ['editorUnavailable', 'documentBusy'].includes(error.code));
    assert.equal(documentText(f.entry), 'unchanged');
    assert.equal(f.editor.calls, 0);
    f.session.saves.clear(); f.session.diskReads.clear();
    f.session.dispose();
  }
});
