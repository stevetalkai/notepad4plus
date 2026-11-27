import test from 'node:test';
import assert from 'node:assert/strict';
import { markdownPreviewFullText, installMarkdownPreviewClipboard, runMarkdownPreviewClipboardCommand } from './markdownPreviewClipboard.js';
import { deferred } from './markdownPreviewTestSupport.js';

test('explicit preview copy is scoped, deduplicated, and excludes action labels from full text without changing content', async () => {
  const writes = [], listeners = new Map(), waiting = deferred();
  const anchor = { nodeType: 3 }, focus = { nodeType: 3 }, ignored = [{ hidden: false }, { hidden: true }];
  const selection = { isCollapsed: false, rangeCount: 1, anchorNode: anchor, focusNode: focus, toString: () => 'chosen text' };
  const page = { activeElement: null, getSelection: () => selection, contains: node => node === host,
    addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name) };
  const host = { ownerDocument: page, isConnected: true, dataset: { previewCurrent: 'true' },
    matches: selector => selector === '[data-markdown-preview]', closest: () => null,
    contains: node => [host, anchor, focus].includes(node), querySelectorAll: () => ignored,
    get innerText() { return ignored.every(node => node.hidden) ? 'rendered text' : 'rendered text Copy ¶'; } };
  anchor.parentElement = { closest: () => host };
  const platform = { writeClipboardText: payload => { writes.push(payload); return waiting.promise; } };
  const remove = installMarkdownPreviewClipboard(host, platform, error => { throw error; });
  assert.equal(writes.length, 0);
  let prevented = false;
  listeners.get('copy')({ preventDefault: () => { prevented = true; }, stopImmediatePropagation() {} });
  const same = runMarkdownPreviewClipboardCommand({ id: 'copy', platform, root: page }); await Promise.resolve();
  assert.equal(prevented, true); assert.equal(writes.length, 1); waiting.resolve(); assert.equal(await same, true);
  assert.deepEqual(writes[0], { text: 'chosen text', columnBlockLineCount: null });
  assert.equal(markdownPreviewFullText(host), 'rendered text'); assert.deepEqual(ignored.map(node => node.hidden), [false, true]);
  for (const change of [() => { selection.focusNode = {}; }, () => { selection.focusNode = focus; host.dataset.previewCurrent = 'false'; },
    () => { host.dataset.previewCurrent = 'true'; page.activeElement = { closest: () => ({}) }; }]) {
    change(); assert.equal(await runMarkdownPreviewClipboardCommand({ id: 'copy', platform, root: page }), false);
  }
  assert.equal(writes.length, 1); remove(); assert.equal(listeners.size, 0);
});
