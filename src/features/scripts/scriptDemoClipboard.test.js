import test from 'node:test';
import assert from 'node:assert/strict';
import { copyScriptDemoSelection, installScriptDemoClipboard } from './scriptDemoClipboard.js';
import { runScriptDemoCommand } from './scriptDemoCommands.js';
import { deferred, flushScriptTasks } from './scriptTestSupport.js';

function fixture() {
  const members = new Set(), handlers = new Map(), writes = [], errors = [];
  const page = { activeElement: null, getSelection: () => selection, contains: node => node === host,
    addEventListener: (name, handler) => handlers.set(name, handler), removeEventListener: name => handlers.delete(name) };
  const host = { isConnected: true, ownerDocument: page, contains: node => members.has(node) };
  const field = { tagName: 'TEXTAREA', value: 'A中文😀\r\nB', selectionStart: 1, selectionEnd: 5,
    closest: () => host, select() { this.selectionStart = 0; this.selectionEnd = this.value.length; } };
  const textNode = {}, otherNode = {};
  members.add(field); members.add(textNode);
  const selection = { isCollapsed: false, rangeCount: 1, anchorNode: textNode, focusNode: textNode, toString: () => 'selected report' };
  const platform = { writeClipboardText: async payload => { writes.push(payload); } };
  page.activeElement = field;
  const event = () => ({ defaultPrevented: false, preventDefault() { this.defaultPrevented = true; },
    stopImmediatePropagation() { this.stopped = true; } });
  return { page, host, field, textNode, otherNode, selection, platform, writes, errors, handlers, event };
}

test('demo selection copy captures just the selected read-only input before asynchronous writing', async () => {
  const f = fixture(), expected = f.field.value.slice(1, 5);
  const copying = copyScriptDemoSelection({ platform: f.platform, root: f.page });
  f.field.selectionStart = 0; f.field.selectionEnd = f.field.value.length;
  assert.equal(await copying, true); assert.deepEqual(f.writes, [{ text: expected, columnBlockLineCount: null }]);
});

test('selected report/diff text is copyable but a selection reaching outside the demo is rejected', async () => {
  const f = fixture(); f.page.activeElement = { tagName: 'DIV', closest: () => f.host };
  assert.equal(await copyScriptDemoSelection({ platform: f.platform, root: f.page }), true);
  assert.equal(f.writes[0].text, 'selected report');
  f.selection.focusNode = f.otherNode;
  assert.equal(await copyScriptDemoSelection({ platform: f.platform, root: f.page }), false);
  f.selection.focusNode = f.textNode; f.page.activeElement = { closest: () => null };
  assert.equal(await copyScriptDemoSelection({ platform: f.platform, root: f.page }), false);
  assert.equal(f.writes.length, 1);
});

test('empty input selection consumes copy without clearing the existing clipboard', async () => {
  const f = fixture(); f.field.selectionEnd = f.field.selectionStart;
  assert.equal(await copyScriptDemoSelection({ platform: f.platform, root: f.page }), true);
  assert.equal(f.writes.length, 0);
});

test('browser copy and native Copy share one pending write', async () => {
  const f = fixture(), pending = deferred(); let calls = 0;
  f.platform.writeClipboardText = () => { calls++; return pending.promise; };
  const remove = installScriptDemoClipboard(f.host, f.platform, error => f.errors.push(error));
  const event = f.event(); f.handlers.get('copy')(event);
  const native = copyScriptDemoSelection({ platform: f.platform, root: f.page });
  await flushScriptTasks(); assert.equal(calls, 1); assert.equal(event.defaultPrevented, true); assert.equal(event.stopped, true);
  pending.resolve(); assert.equal(await native, true); remove(); assert.equal(f.handlers.size, 0);
});

test('an unmounted browser copy listener ignores its late error and does not intercept another input', async () => {
  const f = fixture(), pending = deferred();
  f.platform.writeClipboardText = () => pending.promise;
  const remove = installScriptDemoClipboard(f.host, f.platform, error => f.errors.push(error));
  f.handlers.get('copy')(f.event()); await flushScriptTasks(); remove();
  pending.reject({ code: 'clipboardWrite' }); await flushScriptTasks(); assert.equal(f.errors.length, 0);
  const remove2 = installScriptDemoClipboard(f.host, f.platform, error => f.errors.push(error));
  f.page.activeElement = { closest: () => null }; const event = f.event(); f.handlers.get('copy')(event);
  assert.equal(event.defaultPrevented, false); remove2();
});

test('native commands never reach a hidden body while a closed demo is stopping', async () => {
  const f = fixture(), state = { open: false }, closes = [];
  const demo = { controller: { protected: () => true, getSnapshot: () => state },
    actions: { close: () => closes.push('close'), fail: error => f.errors.push(error) } };
  for (const id of ['copy', 'cut', 'paste', 'new', 'undo', 'save', 'find']) {
    assert.equal(await runScriptDemoCommand({ id, demo, platform: f.platform, root: f.page }), true);
  }
  assert.equal(f.writes.length, 0);
  await runScriptDemoCommand({ id: 'close', demo, platform: f.platform, root: f.page }); assert.equal(closes.length, 1);
  assert.equal(await runScriptDemoCommand({ id: 'copy', demo: null, platform: f.platform, root: f.page }), false);
});

test('native Select All selects only the focused demo input and never modifies it', async () => {
  const f = fixture(), demo = { controller: { protected: () => true }, actions: {} }, original = f.field.value;
  await runScriptDemoCommand({ id: 'select-all', demo, platform: f.platform, root: f.page });
  assert.equal(f.field.selectionStart, 0); assert.equal(f.field.selectionEnd, original.length); assert.equal(f.field.value, original);
});

test('late native copy failure from a prior presentation cannot appear in a new demonstration', async () => {
  const f = fixture(), pending = deferred(); f.platform.writeClipboardText = () => pending.promise;
  const state = { open: true, plugin: {} }, demo = { controller: { protected: () => true, getSnapshot: () => state },
    actions: { fail: error => f.errors.push(error) } };
  const copying = runScriptDemoCommand({ id: 'copy', demo, platform: f.platform, root: f.page });
  await flushScriptTasks(); state.plugin = {}; pending.reject({ code: 'clipboardWrite' }); await copying;
  assert.equal(f.errors.length, 0);
});
