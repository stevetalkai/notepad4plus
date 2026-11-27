import test from 'node:test';
import assert from 'node:assert/strict';
import { formatJSONEditorDocument, isJSONFormattingModel } from './JSONFormatting.js';

function harness(name = 'a.jsonc') {
  let source = '{/* comment */"a":1}\r', version = 1;
  const applied = [];
  const model = { jsoncDocument: true, getLanguageId: () => 'json', isDisposed: () => false,
    getValueLength: () => source.length, getLineCount: () => 1, getAlternativeVersionId: () => version,
    serializeText: () => source, getValue: () => source,
    replaceUndoable: (text, eol) => { applied.push({ text, eol }); source = text; version++; } };
  const entry = { buffer: model, metadata: { id: 'doc', name, eol: 'CR', revision: 1, path: '/a.jsonc' } };
  const editor = { getModel: () => model, getRawOptions: () => ({ readOnly: false }), focus() {} };
  const session = { entries: new Map([['doc', entry]]), saves: new Set(), diskReads: new Set(), publish() {}, startEditing() {} };
  return { model, entry, editor, session, applied, edit: text => { source = text; version++; } };
}

test('JSON formatting preserves serialized CR text and applies one undoable replacement', async () => {
  const h = harness();
  const result = await formatJSONEditorDocument({ ...h, documentId: 'doc', formatText: async (source, format) => {
    assert.equal(source, '{/* comment */"a":1}\r'); assert.equal(format, 'jsonc');
    return { ok: true, text: '{\r  /* comment */"a": 1\r}\r' };
  } });
  assert.equal(result.unchanged, false);
  assert.deepEqual(h.applied, [{ text: '{\r  /* comment */"a": 1\r}\r', eol: 'CR' }]);
});

test('async formatting rejects edits, reloads, rename, protection, and switched editors', async () => {
  const changes = [h => h.edit('new text'), h => h.entry.metadata.revision++, h => h.entry.metadata.name = 'b.json',
    h => h.session.entries.set('doc', { ...h.entry }), h => h.editor.getModel = () => null,
    h => h.entry.metadata.readOnlyInEditor = true, h => h.session.fileRenamePending = Promise.resolve(),
    h => h.session.saves.add('doc'), h => h.session.diskReads.add('doc')];
  for (const change of changes) {
    const h = harness();
    await assert.rejects(formatJSONEditorDocument({ ...h, documentId: 'doc', formatText: async () => {
      change(h); return { ok: true, text: 'old result' };
    } }), error => error.code === 'jsonFormatChanged');
    assert.deepEqual(h.applied, []);
  }
});

test('mixed newline formatting updates the stored ending to the formatter output', async () => {
  const h = harness(); h.entry.metadata.eol = 'LF'; h.edit('{\n"a":1,\r\n"b":2\n}');
  await formatJSONEditorDocument({ ...h, documentId: 'doc', formatText: async () => ({ ok: true, text: '{\r\n  "a": 1,\r\n  "b": 2\r\n}' }) });
  assert.equal(h.entry.nextLineEnding, 'CRLF');
  assert.equal(h.applied[0].eol, 'CRLF');
});

test('invalid and unchanged JSON do not create undo steps; filename still selects JSON5', async () => {
  const h = harness('a.json5');
  await assert.rejects(formatJSONEditorDocument({ ...h, documentId: 'doc', formatText: async (source, format) => {
    assert.equal(format, 'json5'); return { ok: false, errorCode: 'invalid' };
  } }), error => error.code === 'jsonFormatInvalid');
  const result = await formatJSONEditorDocument({ ...h, documentId: 'doc', formatText: async source => ({ ok: true, text: source }) });
  assert.equal(result.unchanged, true); assert.deepEqual(h.applied, []);
  h.model.performanceLarge = true;
  assert.equal(isJSONFormattingModel(h.model), false);
});
