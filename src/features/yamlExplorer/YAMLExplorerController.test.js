import test from 'node:test';
import assert from 'node:assert/strict';
import { YAMLExplorerController, YAML_EXPLORER_MAX_TEXT_LENGTH, YAML_EXPLORER_MAX_LINE_COUNT } from './YAMLExplorerController.js';
import { parseYAMLDocuments } from './core/document.js';

const SAMPLE = 'defaults: &base\n  enabled: true\nservice:\n  inherited: *base\n  token: !secret abc\n---\nkind: ConfigMap\nmetadata:\n  name: example\n';
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
function model(text) {
  return { text, revision: 1, reads: 0, requestedLanguage: 'yaml',
    getAlternativeVersionId() { return this.revision; }, isDisposed: () => false,
    getValue() { this.reads++; return this.text; }, getValueLength() { return this.lengthOverride ?? this.text.length; },
    getLineCount() { return this.linesOverride ?? this.text.split('\n').length; },
    getPositionAt(offset) { const lines = this.text.slice(0, offset).split('\n'); return { lineNumber: lines.length, column: lines.at(-1).length + 1 }; },
    getOffsetAt(position) { return this.text.split('\n').slice(0, position.lineNumber - 1).reduce((sum, line) => sum + line.length + 1, 0) + position.column - 1; },
  };
}
function editor(buffer, offset = 0) {
  const listeners = new Set();
  return { buffer, position: buffer.getPositionAt(offset), selected: null, focuses: 0,
    getModel() { return this.buffer; }, getPosition() { return this.position; },
    setSelection(range) { this.selected = range; this.position = { lineNumber: range.startLineNumber, column: range.startColumn }; listeners.forEach(callback => callback()); },
    revealRangeInCenterIfOutsideViewport() {}, focus() { this.focuses++; },
    onDidChangeCursorSelection(callback) { listeners.add(callback); return { dispose: () => listeners.delete(callback) }; },
    move(offset) { this.position = this.buffer.getPositionAt(offset); listeners.forEach(callback => callback()); },
  };
}
function fixture({ text = SAMPLE, parse = parseYAMLDocuments, offset = 0, platform } = {}) {
  const buffer = model(text), entry = { buffer, metadata: { name: 'config.yaml' } }, listeners = new Set();
  const primary = editor(buffer, offset), secondary = editor(buffer), timers = new Map(), parses = [], writes = [];
  let timerId = 0;
  const session = { activeId: 'a', entries: new Map([['a', entry]]),
    subscribe(callback) { listeners.add(callback); return () => listeners.delete(callback); } };
  const splitController = { primaryEditor: { current: primary }, secondaryEditor: { current: secondary }, focusedRole: 'secondary', subscribe: () => () => {} };
  const controller = new YAMLExplorerController({ session, split: { controller: splitController }, enabled: true,
    platform: platform ?? { writeClipboardText: async request => { writes.push(request); } },
    parse(source) { const result = Promise.resolve(parse(source)); parses.push(result); return result; },
    setTimer(callback) { const id = ++timerId; timers.set(id, callback); return id; }, clearTimer(id) { timers.delete(id); } });
  controller.connect();
  return { controller, buffer, entry, session, primary, secondary, writes, parses,
    emit: () => listeners.forEach(callback => callback()),
    flushTimers: () => { const callbacks = [...timers.values()]; timers.clear(); callbacks.forEach(callback => callback()); },
    settled: async () => { await Promise.all(parses); await Promise.resolve(); } };
}
const nodeAt = (controller, path) => controller.getSnapshot().document.nodesByPath.get(JSON.stringify(path));

test('YAML follows the primary cursor across documents and copies aliases and tagged source without editing models', async () => {
  const f = fixture({ offset: SAMPLE.indexOf('example') }); await f.settled();
  assert.equal(f.controller.getSnapshot().documentIndex, 1);
  f.secondary.move(SAMPLE.indexOf('enabled'));
  assert.equal(f.controller.getSnapshot().documentIndex, 1);
  assert.equal(f.controller.selectDocument(0), true);
  const alias = nodeAt(f.controller, ['service', 'inherited']), token = nodeAt(f.controller, ['service', 'token']);
  assert.equal(await f.controller.copy('copyValue', alias), true);
  assert.deepEqual(f.writes.at(-1), { text: '*base', columnBlockLineCount: null });
  assert.equal(await f.controller.copy('copyValue', token), true); assert.equal(f.writes.at(-1).text, '!secret abc');
  assert.equal(await f.controller.copy('copyJSONPointer', token), false);
  assert.equal(f.controller.selectNode(token), true);
  assert.deepEqual({ lineNumber: f.primary.selected.startLineNumber, column: f.primary.selected.startColumn }, f.buffer.getPositionAt(token.keyStartOffset));
  assert.equal(f.primary.focuses, 0); assert.equal(f.secondary.focuses, 0);
  f.primary.move(SAMPLE.indexOf('example')); assert.equal(f.controller.getSnapshot().documentIndex, 1);
  assert.equal(f.buffer.text, SAMPLE); assert.equal(f.buffer.revision, 1); f.controller.dispose();
});

test('YAML reparsing retains the document and selected path, rejects late results, and protects exact UTF-16 and line limits', async () => {
  const pending = [], f = fixture({ parse: text => { const request = deferred(); pending.push({ ...request, text }); return request.promise; } });
  const b = { buffer: model('first: old\n---\nname: chosen\n'), metadata: { name: 'other.yml' } };
  f.session.entries.set('b', b); f.session.activeId = 'b'; f.primary.buffer = b.buffer; f.emit();
  pending[1].resolve(await parseYAMLDocuments(pending[1].text)); await pending[1].promise; await Promise.resolve();
  pending[0].resolve(await parseYAMLDocuments(pending[0].text)); await f.settled();
  assert.equal(f.controller.getSnapshot().documentId, 'b'); f.controller.selectDocument(1, { reveal: false });
  const old = nodeAt(f.controller, ['name']); f.controller.selectNode(old, { reveal: false });
  b.buffer.text = 'first: changed\n---\ninserted: true\nname: next\n'; b.buffer.revision++; f.emit(); f.flushTimers();
  pending[2].resolve(await parseYAMLDocuments(pending[2].text)); await f.settled();
  assert.equal(f.controller.getSnapshot().documentIndex, 1); assert.equal(f.controller.getSnapshot().selectedId, nodeAt(f.controller, ['name']).id);
  assert.equal(f.controller.selectNode(old), false);
  b.buffer.text = 'items:\n  - good\n broken: value\n'; b.buffer.revision++; f.emit(); f.flushTimers();
  pending[3].resolve(await parseYAMLDocuments(pending[3].text)); await f.settled();
  assert.equal(f.controller.getSnapshot().status, 'error'); assert.equal(f.controller.revealError(), true);
  assert.deepEqual({ lineNumber: f.primary.selected.startLineNumber, column: f.primary.selected.startColumn }, b.buffer.getPositionAt(f.controller.getSnapshot().error.offset));
  b.buffer.text = 'name: valid\n'; b.buffer.lengthOverride = YAML_EXPLORER_MAX_TEXT_LENGTH;
  b.buffer.linesOverride = YAML_EXPLORER_MAX_LINE_COUNT; b.buffer.revision++; f.emit(); f.flushTimers();
  pending[4].resolve(await parseYAMLDocuments(pending[4].text)); await f.settled(); assert.equal(f.controller.getSnapshot().status, 'ready');
  for (const tooLarge of [() => { b.buffer.lengthOverride++; }, () => { b.buffer.lengthOverride = 10; b.buffer.linesOverride++; }]) {
    const reads = b.buffer.reads; tooLarge(); b.buffer.revision++; f.emit();
    assert.equal(f.controller.getSnapshot().status, 'large'); assert.equal(b.buffer.reads, reads); assert.equal(pending.length, 5);
  }
  b.buffer.lengthOverride = 10; b.buffer.linesOverride = 1; b.buffer.revision++; f.emit(); f.flushTimers();
  f.controller.setEnabled(false); pending[5].resolve(await parseYAMLDocuments(pending[5].text)); await f.settled();
  assert.equal(f.controller.getSnapshot().status, 'idle'); f.controller.dispose();
});

test('YAML search works directly and a late clipboard error cannot affect another YAML document', async () => {
  const copy = deferred();
  const f = fixture({ platform: { writeClipboardText: () => copy.promise } }); await f.settled();
  assert.equal(await f.controller.beginSearch(), true);
  assert.equal(await f.controller.setSearchQuery('inherited'), true);
  assert.deepEqual(f.controller.getSnapshot().search.results.map(result => result.node.path), [['service', 'inherited']]);
  f.controller.selectDocument(1, { reveal: false });
  assert.equal(f.controller.getSnapshot().search.open, false); assert.equal(f.controller.getSnapshot().documentIndex, 1);
  assert.equal(await f.controller.beginSearch(), true); await f.controller.setSearchQuery('example');
  assert.deepEqual(f.controller.getSnapshot().search.results.map(result => result.node.path), [['metadata', 'name']]);
  const copying = f.controller.copy('copyValue', nodeAt(f.controller, ['metadata', 'name']));
  f.controller.setEnabled(false); copy.reject({ code: 'clipboardWrite' }); assert.equal(await copying, false);
  assert.equal(f.controller.getSnapshot().copyError, null); assert.equal(f.controller.getSnapshot().search.open, false); f.controller.dispose();
});
