import assert from 'node:assert/strict';
import test from 'node:test';

import {
  JSONDocumentFormat,
  findNodeByPathOrAncestor,
  parseJSONDocument,
} from './document.js';
import { formatJSONDocumentModel, formatJSONDocumentText } from './formatDocument.js';
import { revealIndexedNode } from './revealNode.js';

test('JSON5 positions use source UTF-16 offsets and keep special object keys', async () => {
  const source = `{emoji:'😀', '__proto__': {value: 1}, 'a/b~c': 2}`;
  const parsed = await parseJSONDocument(source, JSONDocumentFormat.json5);
  assert.equal(parsed.ok, true);
  const document = parsed.document;
  const node = document.nodesByPath.get(JSON.stringify(['__proto__', 'value']));
  assert.equal(source.slice(node.startOffset, node.endOffset), '1');
  assert.equal(source.slice(node.keyStartOffset, node.keyEndOffset), 'value');
  assert.equal(Object.getPrototypeOf(document.root.value), null);
  assert.equal(document.root.value.__proto__.value, 1);
  assert.equal(findNodeByPathOrAncestor(document, ['__proto__', 'missing']).key, '__proto__');
});

test('all three formats preserve the original line ending and terminal-line-break choice', async () => {
  for (const format of Object.values(JSONDocumentFormat)) {
    for (const eol of ['\n', '\r\n', '\r']) {
      for (const trailing of ['', eol + eol]) {
        const source = `{${eol}"a":1,${eol}"b":2${eol}}${trailing}`;
        const result = await formatJSONDocumentText(source, format);
        assert.equal(result.ok, true, `${format}: ${JSON.stringify(eol)}`);
        const lineBreaks = result.text.match(/\r\n|\r|\n/gu) ?? [];
        assert.equal(lineBreaks.length > 0, true);
        assert.deepEqual([...new Set(lineBreaks)], [eol]);
        assert.equal(result.text.endsWith(eol), Boolean(trailing));
        assert.equal(result.text.endsWith(eol + eol), false);
      }
    }
  }
});

function editingTarget(source) {
  const calls = [];
  const model = {
    source,
    version: 1,
    disposed: false,
    getValue() { return this.source; },
    getAlternativeVersionId() { return this.version; },
    isDisposed() { return this.disposed; },
    getFullModelRange() { return { full: true }; },
  };
  const editor = {
    model,
    getModel() { return this.model; },
    pushUndoStop() { calls.push('undo'); },
    executeEdits(_source, edits) { calls.push(edits); return true; },
    focus() { calls.push('focus'); },
  };
  return { editor, model, calls };
}

test('pending formatting cannot apply to a changed version, switched model, or disposed model', async () => {
  const mutations = [
    target => { target.model.version += 1; },
    target => { target.editor.model = editingTarget('{"other":2}').model; },
    target => { target.model.disposed = true; },
  ];
  for (const mutate of mutations) {
    const target = editingTarget('{"a":1}');
    const pending = formatJSONDocumentModel({ ...target, format: JSONDocumentFormat.json });
    mutate(target);
    assert.deepEqual(await pending, { ok: false, errorCode: 'changed' });
    assert.deepEqual(target.calls, []);
  }
});

test('unchanged formatting leaves undo history alone and rejected edits report failure', async () => {
  const unchanged = editingTarget('{\n  "a": 1\n}');
  assert.deepEqual(
    await formatJSONDocumentModel({ ...unchanged, format: JSONDocumentFormat.json }),
    { ok: true, unchanged: true },
  );
  assert.deepEqual(unchanged.calls, []);

  const rejected = editingTarget('{"a":1}');
  rejected.editor.executeEdits = () => false;
  assert.deepEqual(
    await formatJSONDocumentModel({ ...rejected, format: JSONDocumentFormat.json }),
    { ok: false, errorCode: 'failed' },
  );
  assert.deepEqual(rejected.calls, ['undo']);
});

test('revealing a named node selects its key and an array scalar selects its full UTF-16 value', async () => {
  const source = '{"emoji":"😀","list":["😀"]}';
  const { document } = await parseJSONDocument(source);
  const selections = [];
  const model = {
    getValueLength: () => source.length,
    getPositionAt: offset => ({ lineNumber: 1, column: offset + 1 }),
  };
  let focused = false;
  const editor = {
    getModel: () => model,
    setSelection: selection => selections.push(selection),
    revealRangeInCenterIfOutsideViewport: () => {},
    focus: () => { focused = true; },
  };
  const named = document.nodesByPath.get(JSON.stringify(['emoji']));
  const scalar = document.nodesByPath.get(JSON.stringify(['list', 0]));
  revealIndexedNode(editor, null, named);
  revealIndexedNode(editor, null, scalar, true);
  assert.deepEqual(
    selections.map(({ startColumn, endColumn }) => source.slice(startColumn - 1, endColumn - 1)),
    ['"emoji"', '"😀"'],
  );
  assert.equal(selections[1].endColumn - selections[1].startColumn, 4);
  assert.equal(focused, true);
});
