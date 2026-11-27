import test from 'node:test';
import assert from 'node:assert/strict';
import { JSONExplorerController, JSON_EXPLORER_MAX_TEXT_LENGTH, JSON_EXPLORER_MAX_LINE_COUNT } from './JSONExplorerController.js';
import { parseJSONDocument } from './core/document.js';

const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
function model(text) {
  return {
    text, revision: 1, reads: 0, requestedLanguage: 'json',
    getAlternativeVersionId() { return this.revision; }, isDisposed: () => false,
    getValue() { this.reads++; return this.text; },
    getValueLength() { return this.lengthOverride ?? this.text.length; },
    getLineCount() { return this.linesOverride ?? this.text.split('\n').length; },
    getPositionAt(offset) { const lines = this.text.slice(0, offset).split('\n'); return { lineNumber: lines.length, column: lines.at(-1).length + 1 }; },
    getOffsetAt(position) { const lines = this.text.split('\n'); return lines.slice(0, position.lineNumber - 1).reduce((sum, line) => sum + line.length + 1, 0) + position.column - 1; },
  };
}
function editor(buffer) {
  const selections = new Set(), changes = new Set();
  return {
    buffer, position: { lineNumber: 1, column: 1 }, selected: null, focuses: 0, reveals: 0,
    getModel() { return this.buffer; }, getPosition() { return this.position; },
    setSelection(range) { this.selected = range; this.position = { lineNumber: range.startLineNumber, column: range.startColumn }; selections.forEach(callback => callback()); },
    revealRangeInCenterIfOutsideViewport() { this.reveals++; }, focus() { this.focuses++; },
    onDidChangeCursorSelection(callback) { selections.add(callback); return { dispose: () => selections.delete(callback) }; },
    onDidChangeModel(callback) { changes.add(callback); return { dispose: () => changes.delete(callback) }; },
    move(offset) { this.position = this.buffer.getPositionAt(offset); selections.forEach(callback => callback()); },
  };
}
function fixture({ parse = parseJSONDocument, text = '{"name":"Ada","active":true}', name = 'test.json', platform } = {}) {
  const buffer = model(text), entry = { buffer, metadata: { name } }, sessionListeners = new Set(), splitListeners = new Set();
  const primary = editor(buffer), secondary = editor(buffer), timers = new Map(), parses = [], writes = [];
  let timerId = 0;
  const session = { activeId: 'a', entries: new Map([['a', entry]]),
    subscribe(callback) { sessionListeners.add(callback); return () => sessionListeners.delete(callback); } };
  const splitController = { primaryEditor: { current: primary }, secondaryEditor: { current: secondary }, focusedRole: 'secondary',
    subscribe(callback) { splitListeners.add(callback); return () => splitListeners.delete(callback); } };
  // The real hook returns a wrapper, rather than exposing SplitEditors methods directly.
  const split = { controller: splitController, primaryEditor: splitController.primaryEditor, focusedRole: 'secondary' };
  const controller = new JSONExplorerController({ session, split, enabled: true,
    platform: platform ?? { writeClipboardText: async request => { writes.push(request); } },
    parse(source, format) { const result = Promise.resolve(parse(source, format)); parses.push(result); return result; },
    setTimer(callback, delay) { const id = ++timerId; timers.set(id, { callback, delay }); return id; },
    clearTimer(id) { timers.delete(id); } });
  const emit = () => sessionListeners.forEach(callback => callback());
  const flushTimers = () => { const callbacks = [...timers.values()]; timers.clear(); callbacks.forEach(item => item.callback()); };
  const settled = async () => { await Promise.all(parses); await Promise.resolve(); };
  controller.connect();
  return { controller, session, splitController, buffer, entry, primary, secondary, writes, timers, parses, emit, flushTimers, settled };
}
const nodeAt = (controller, path) => controller.getSnapshot().document.nodesByPath.get(JSON.stringify(path));

test('primary split wrapper routes structure and cursor selection without editing text or taking secondary focus', async () => {
  const f = fixture(); await f.settled();
  const name = nodeAt(f.controller, ['name']), before = f.buffer.text;
  assert.equal(f.controller.selectNode(name), true);
  assert.equal(f.primary.selected.startColumn, name.keyStartOffset + 1);
  assert.equal(f.primary.selected.endColumn, name.keyEndOffset + 1);
  assert.equal(f.primary.focuses, 0); assert.equal(f.secondary.focuses, 0);
  f.primary.move(before.indexOf('true'));
  assert.equal(f.controller.getSnapshot().selectedId, nodeAt(f.controller, ['active']).id);
  f.secondary.move(before.indexOf('Ada'));
  assert.equal(f.controller.getSnapshot().selectedId, nodeAt(f.controller, ['active']).id);
  assert.equal(f.controller.openInEditor(name), true); assert.equal(f.primary.focuses, 1);
  assert.equal(f.buffer.text, before); assert.equal(f.buffer.revision, 1);
  f.controller.dispose();
});

test('late parsing cannot replace another document or a closed view, while edits retain the selected path', async () => {
  const pending = [];
  const f = fixture({ parse: (text, format) => { const request = deferred(); pending.push({ ...request, text, format }); return request.promise; } });
  const b = { buffer: model('{"other":2}'), metadata: { name: 'other.json' } };
  f.session.entries.set('b', b); f.session.activeId = 'b'; f.primary.buffer = b.buffer; f.emit();
  pending[1].resolve(await parseJSONDocument(pending[1].text, pending[1].format));
  await pending[1].promise; await Promise.resolve();
  pending[0].resolve(await parseJSONDocument(pending[0].text, pending[0].format)); await f.settled();
  assert.equal(f.controller.getSnapshot().documentId, 'b');
  const old = nodeAt(f.controller, ['other']); f.controller.selectNode(old, { reveal: false });
  b.buffer.text = '{"inserted":1,"other":3}'; b.buffer.revision++; f.emit(); f.flushTimers();
  pending[2].resolve(await parseJSONDocument(pending[2].text, pending[2].format)); await f.settled();
  assert.equal(f.controller.getSnapshot().selectedId, nodeAt(f.controller, ['other']).id);
  assert.equal(f.controller.selectNode(old), false);
  b.buffer.text = '{"closed":4}'; b.buffer.revision++; f.emit(); f.flushTimers();
  f.controller.setEnabled(false);
  pending[3].resolve(await parseJSONDocument(pending[3].text, pending[3].format)); await f.settled();
  assert.equal(f.controller.getSnapshot().status, 'idle'); f.controller.dispose();
});

test('format changes reparse JSONC and JSON5 and invalid content locates its error in the current primary model', async () => {
  const source = '{\n // comment\n "value":1,\n}';
  const f = fixture({ text: source }); await f.settled();
  assert.equal(f.controller.getSnapshot().status, 'error');
  const error = f.controller.getSnapshot().error;
  assert.equal(f.controller.revealError(), true);
  assert.deepEqual({ lineNumber: f.primary.selected.startLineNumber, column: f.primary.selected.startColumn }, f.buffer.getPositionAt(error.offset));
  f.entry.metadata.name = 'settings.jsonc'; f.emit(); await f.settled();
  assert.equal(f.controller.getSnapshot().format, 'jsonc'); assert.equal(f.controller.getSnapshot().status, 'ready');
  f.entry.metadata.name = 'settings.json5'; f.buffer.text = "{unquoted:'value', hex:0xff}"; f.buffer.revision++; f.emit(); await f.settled();
  assert.equal(f.controller.getSnapshot().format, 'json5'); assert.equal(nodeAt(f.controller, ['hex']).value, 255);
  // A newly installed primary editor must immediately follow its own cursor.
  const replacement = editor(f.buffer); replacement.position = f.buffer.getPositionAt(f.buffer.text.indexOf('0xff'));
  f.splitController.primaryEditor.current = replacement; f.controller.reconcile();
  assert.equal(f.controller.getSnapshot().selectedId, nodeAt(f.controller, ['hex']).id);
  f.controller.dispose();
});

test('size protection uses UTF-16 units and line count, permits exact limits and never reads oversized text', async () => {
  let calls = 0;
  const f = fixture({ parse: async () => { calls++; return { ok: false, error: { offset: 0, length: 1, message: 'fixture' } }; } });
  await f.settled();
  f.buffer.lengthOverride = JSON_EXPLORER_MAX_TEXT_LENGTH; f.buffer.linesOverride = JSON_EXPLORER_MAX_LINE_COUNT;
  f.buffer.revision++; f.emit(); f.flushTimers(); await f.settled();
  assert.equal(calls, 2); assert.notEqual(f.controller.getSnapshot().status, 'large');
  for (const change of [() => { f.buffer.lengthOverride++; }, () => { f.buffer.lengthOverride = 10; f.buffer.linesOverride++; },
    () => { f.buffer.linesOverride = 1; f.buffer.performanceLarge = true; }]) {
    const reads = f.buffer.reads; change(); f.buffer.revision++; f.emit();
    assert.equal(f.controller.getSnapshot().status, 'large'); assert.equal(f.buffer.reads, reads); assert.equal(calls, 2);
  }
  f.controller.dispose();
});

test('node copy preserves source semantics and a late clipboard failure cannot affect a different or closed document', async () => {
  const pending = deferred(), writes = [];
  const f = fixture({ platform: { writeClipboardText: request => { writes.push(request); return pending.promise; } } });
  await f.settled();
  assert.equal(await f.controller.copy('copyKey', f.controller.getSnapshot().document.root), false);
  assert.equal(await f.controller.copy('copyJSONPointer', f.controller.getSnapshot().document.root), false);
  const copying = f.controller.copy('copyValue', nodeAt(f.controller, ['name']));
  assert.deepEqual(writes, [{ text: 'Ada', columnBlockLineCount: null }]);
  f.controller.setEnabled(false); pending.reject({ code: 'clipboardWrite' });
  assert.equal(await copying, false); assert.equal(f.controller.getSnapshot().copyError, null);
  f.controller.setEnabled(true); await f.settled();
  f.controller.platform = { writeClipboardText: async request => { writes.push(request); } };
  assert.equal(await f.controller.copy('copyJSONPath', nodeAt(f.controller, ['name'])), true);
  assert.equal(writes.at(-1).text, '$.name'); assert.equal(f.controller.getSnapshot().copiedAction, 'copyJSONPath');
  assert.equal(f.buffer.text, '{"name":"Ada","active":true}'); f.controller.dispose();
});
