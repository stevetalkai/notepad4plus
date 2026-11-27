import test from 'node:test';
import assert from 'node:assert/strict';
import { captureScriptInput, scriptEol, isScriptInputCurrent } from './scriptInputSnapshot.js';
import { scriptFixture } from './scriptTestSupport.js';

test('context uses main eol precedence including empty and single line', () => {
  assert.equal(scriptEol(''), '\n'); assert.equal(scriptEol('one'), '\n');
  assert.equal(scriptEol('a\nb\nc\r\nd'), '\r\n'); assert.equal(scriptEol('a\nb\r'), '\r');
});

test('whole input freezes params, body and 1:1 cursor independently of caret', t => {
  const f = scriptFixture({ documents: [{ id: 'source', name: '标题.txt', text: 'a\r\nb' }] }); t.after(f.dispose);
  f.primary.setSelection(f.selection(2, 2, 2, 2));
  const params = { key: 'old' };
  const input = captureScriptInput({ session: f.session, target: f.primaryTarget(), params }); params.key = 'new';
  assert.deepEqual(input.context.cursor, { line: 1, column: 1 });
  assert.equal(input.context.selection, ''); assert.equal(input.context.text, f.model.getValue());
  assert.equal(input.context.fileName, '标题.txt'); assert.equal(input.context.params.key, 'old');
  assert.equal(input.context.api.normalizeEolHint, 'ctx.text.replace(/\\r\\n|\\r|\\n/g, ctx.eol)');
});

test('reverse emoji selection uses UTF16 offsets with an additional empty cursor', t => {
  const f = scriptFixture({ documents: [{ id: 'source', name: 'u.txt', text: '前😀e\u0301后\r\n下一行' }] }); t.after(f.dispose);
  f.primary.setSelections([f.selection(1, 7, 1, 2), f.selection(2, 1, 2, 1)]);
  const input = captureScriptInput({ session: f.session, target: f.primaryTarget(), selection: true });
  assert.equal(input.context.text, '😀e\u0301后'); assert.equal(input.context.selection, input.context.text);
  assert.equal(input.startOffset, 1); assert.equal(input.endOffset, 6);
  assert.deepEqual(input.context.cursor, { line: 1, column: 2 }); assert.equal(input.context.eol, '\r\n');
  assert.equal(input.text.slice(input.startOffset, input.endOffset), input.context.text);
});

test('selected single line uses full model eol and mixed disk body is not sliced by model offsets', t => {
  const f = scriptFixture({ documents: [{ id: 'source', name: 'mix.txt', text: 'a\r\nb\nc\r' }] }); t.after(f.dispose);
  f.primary.setSelection(f.selection(2, 1, 2, 2));
  const input = captureScriptInput({ session: f.session, target: f.primaryTarget(), selection: true });
  assert.equal(input.context.text, 'b'); assert.equal(input.text, f.model.getValue());
  assert.equal(input.text.slice(input.startOffset, input.endOffset), 'b');
  assert.equal(input.context.eol, scriptEol(f.model.getValue()));
});

test('zero or two nonempty selections are rejected before runtime invocation', t => {
  const f = scriptFixture(); t.after(f.dispose);
  const capture = () => captureScriptInput({ session: f.session, target: f.primaryTarget(), selection: true });
  assert.throws(capture, error => error.code === 'scriptSelectionRequired');
  f.primary.setSelections([f.selection(1, 1, 1, 2), f.selection(1, 2, 1, 3)]);
  assert.throws(capture, error => error.code === 'scriptSelectionRequired'); assert.equal(f.requests.length, 0);
});

test('safe params do not accept nonstrings and preserve literal prototype-name keys', t => {
  const f = scriptFixture(); t.after(f.dispose);
  assert.throws(() => captureScriptInput({ session: f.session, target: f.primaryTarget(), params: { bad: 1 } }), e => e.code === 'scriptInvalidContext');
  const params = JSON.parse('{"__proto__":"literal"}');
  const input = captureScriptInput({ session: f.session, target: f.primaryTarget(), params });
  assert.equal(input.context.params.__proto__, 'literal'); assert.equal(Object.keys(input.context.params).length, 1);
});

test('revision and model version reject editing then undo even when text is identical', async t => {
  const f = scriptFixture(); t.after(f.dispose);
  const input = captureScriptInput({ session: f.session, target: f.primaryTarget() });
  f.model.replaceUndoable('changed', 'LF'); await f.model.undo();
  assert.equal(f.model.getValue(), input.text);
  assert.equal(isScriptInputCurrent(f.session, input, f.primaryTarget()), false);
});
