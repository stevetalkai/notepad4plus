import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import * as rowsModule from './sideBySideRows.js';
import * as clipboard from './sideBySideClipboard.js';

async function component(overrides = {}) {
  const source = await readFile(new URL('./SideBySideDiff.jsx', import.meta.url), 'utf8');
  const compiled = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const module = { exports: {} }, modules = { react: React, 'react/jsx-runtime': jsx,
    './sideBySideRows.js': rowsModule, './sideBySideClipboard.js': clipboard, ...overrides };
  new vm.Script(compiled.code).runInNewContext({ module, exports: module.exports,
    require(name) { if (name.endsWith('.css')) return {}; assert.ok(name in modules, name); return modules[name]; } });
  return module.exports.SideBySideDiff;
}
const SideBySideDiff = await component();
const t = (key, params) => params ? `${key}:${params.count}` : key;
const row = (id, kind, text, oldLineNumber = null, newLineNumber = null) =>
  ({ id, kind, text, oldLineNumber, newLineNumber, omittedLineCount: 0 });
const render = props => renderToStaticMarkup(React.createElement(SideBySideDiff, { t, ...props }));

test('actual component shows source headers, shared rows, separate line numbers, markers and read-only text', () => {
  const html = render({ rows: [row(0, 'unchanged', 'same', 1, 1), row(1, 'removed', 'old', 2),
    row(2, 'removed', 'unpaired', 3), row(3, 'added', 'new', null, 2)] });
  assert.ok(html.includes('role="columnheader">app.current_file'));
  assert.ok(html.includes('role="columnheader">app.result_view'));
  assert.equal((html.match(/class="side-by-side-diff-scroll"/g) ?? []).length, 1);
  assert.equal((html.match(/class="side-by-side-diff-row"/g) ?? []).length, 3);
  assert.equal((html.match(/class="side-by-side-diff-cell is-unchanged"/g) ?? []).length, 2);
  assert.equal((html.match(/class="side-by-side-diff-cell is-empty"/g) ?? []).length, 1);
  assert.ok(html.includes('side-by-side-diff-marker" aria-hidden="true">-'));
  assert.ok(html.includes('side-by-side-diff-marker" aria-hidden="true">+'));
  assert.ok(html.includes('side-by-side-diff-line-number" aria-hidden="true">3'));
  assert.ok(!html.includes('<textarea')); assert.ok(!html.includes('<input')); assert.ok(!html.includes('contenteditable'));
});

test('inline changes remain separated while tabs become four spaces and user text is escaped', () => {
  const html = render({ rows: [row(0, 'removed', '\tA<script>old</script>', 2),
    row(1, 'added', '\tA<script>new</script>', null, 2)] });
  assert.ok(html.includes('    A&lt;script&gt;'));
  assert.ok(html.includes('class="is-changed"'));
  assert.ok(!html.includes('\t')); assert.ok(!html.includes('<script>'));
});

test('omitted rows span both columns and translate the supplied key/count without using stale text', () => {
  const html = render({ rows: [{ ...row(0, 'omitted', 'stale translation'), omittedLineCount: 99,
    omittedTextKey: 'app.omitted_placeholder_lines_in_diff_preview' }] });
  assert.ok(html.includes('aria-colspan="2">app.omitted_placeholder_lines_in_diff_preview:99'));
  assert.ok(!html.includes('stale translation')); assert.ok(!html.includes('side-by-side-diff-cell'));
});

test('precomputed paired rows bypass main-thread pairing, including a deliberately empty list', async () => {
  const Prepared = await component({ './sideBySideRows.js': { buildSideBySideRows() { throw new Error('Unexpected main-thread diff'); } } });
  for (const pairedRows of [[], rowsModule.buildSideBySideRows([row(0, 'added', 'prepared', null, 8)])]) {
    const html = renderToStaticMarkup(React.createElement(Prepared, { rows: [row(0, 'removed', 'not used', 1)], pairedRows, t }));
    assert.ok(!html.includes('not used'));
    assert.equal(html.includes('prepared'), pairedRows.length > 0);
  }
});

function clipboardFixture() {
  const writes = [], errors = [], listeners = new Map();
  const dialog = {}, anchor = { nodeType: 3 }, focus = { nodeType: 3 };
  const selection = { isCollapsed: false, rangeCount: 1, anchorNode: anchor, focusNode: focus,
    toString: () => 'selected    text' };
  const page = { activeElement: { closest: () => dialog, matches: () => false },
    getSelection: () => selection, contains: node => node === host,
    addEventListener: (id, callback, capture) => listeners.set(id, { callback, capture }),
    removeEventListener: (id, callback, capture) => {
      assert.equal(listeners.get(id).callback, callback); assert.equal(listeners.get(id).capture, capture); listeners.delete(id);
    } };
  const host = { isConnected: true, ownerDocument: page, matches: query => query === '[data-side-by-side-diff]',
    contains: node => [host, anchor, focus].includes(node), closest: query => query === 'dialog' ? dialog : host };
  anchor.parentElement = { closest: () => host };
  const platform = { writeClipboardText: async payload => writes.push(payload), onMenu() { throw new Error('Component must not subscribe to native menu'); } };
  return { host, page, selection, platform, writes, errors, listeners, dialog };
}
const copyCommand = f => clipboard.runSideBySideClipboardCommand({ id: 'copy', platform: f.platform, root: f.page });
const copyEvent = () => ({ defaultPrevented: false, prevented: false, stopped: false,
  preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; } });

test('clipboard only writes selected preview text after an explicit copy command and never edits a document', async () => {
  const f = clipboardFixture();
  const dispose = clipboard.installSideBySideClipboard(f.host, f.platform, error => f.errors.push(error));
  assert.deepEqual(f.writes, []); assert.equal(f.listeners.size, 1);
  assert.equal(await clipboard.runSideBySideClipboardCommand({ id: 'paste', platform: f.platform, root: f.page }), false);
  assert.equal(await copyCommand(f), true);
  assert.deepEqual(f.writes, [{ text: 'selected    text', columnBlockLineCount: null }]);
  assert.equal(f.selection.isCollapsed, false); dispose(); assert.equal(f.listeners.size, 0);
});

test('copy refuses a collapsed, empty, mixed or disconnected selection and a different active dialog or field', async () => {
  for (const change of [f => { f.selection.isCollapsed = true; }, f => { f.selection.rangeCount = 0; },
    f => { f.selection.toString = () => ''; }, f => { f.selection.focusNode = {}; },
    f => { f.host.isConnected = false; }, f => { f.page.activeElement = { closest: () => ({}) }; },
    f => { f.page.activeElement = { closest: () => f.dialog, matches: () => true }; }]) {
    const f = clipboardFixture(); change(f); assert.equal(await copyCommand(f), false); assert.deepEqual(f.writes, []);
  }
});

test('browser Copy and native command share one pending write; unrelated browser selection is untouched', async () => {
  const f = clipboardFixture(); let release;
  f.platform.writeClipboardText = payload => { f.writes.push(payload); return new Promise(resolve => { release = resolve; }); };
  const dispose = clipboard.installSideBySideClipboard(f.host, f.platform, error => f.errors.push(error));
  const event = copyEvent(); f.listeners.get('copy').callback(event);
  const pending = copyCommand(f); await Promise.resolve();
  assert.equal(event.prevented, true); assert.equal(event.stopped, true); assert.equal(f.writes.length, 1);
  release(); assert.equal(await pending, true); assert.deepEqual(f.errors, []);
  f.selection.focusNode = {};
  const outside = copyEvent(); f.listeners.get('copy').callback(outside);
  assert.equal(outside.prevented, false); dispose();
});

test('a failed copy is reported while mounted, but a late failure after disposal cannot affect a new preview', async () => {
  const f = clipboardFixture(), failure = { code: 'clipboardWrite' };
  f.platform.writeClipboardText = async () => { throw failure; };
  const dispose = clipboard.installSideBySideClipboard(f.host, f.platform, error => f.errors.push(error));
  f.listeners.get('copy').callback(copyEvent());
  await assert.rejects(copyCommand(f), error => error === failure);
  await Promise.resolve(); assert.deepEqual(f.errors, [failure]); dispose();
  const late = clipboardFixture(); let reject;
  late.platform.writeClipboardText = () => new Promise((_, no) => { reject = no; });
  const remove = clipboard.installSideBySideClipboard(late.host, late.platform, error => late.errors.push(error));
  late.listeners.get('copy').callback(copyEvent());
  const pending = copyCommand(late); await Promise.resolve(); remove(); reject(failure);
  await assert.rejects(pending, error => error === failure); await Promise.resolve();
  assert.deepEqual(late.errors, []);
});
