import test from 'node:test';
import assert from 'node:assert/strict';
import { runJSONExplorerClipboardCommand, installJSONExplorerClipboard } from './jsonExplorerClipboard.js';

test('selected explorer text copies directly, while a focused search input keeps its own Copy', async () => {
  const writes = [], anchor = {}, focus = {}, listeners = new Map();
  const selection = { anchorNode: anchor, focusNode: focus, isCollapsed: false, rangeCount: 1, toString: () => 'related data' };
  const page = { getSelection: () => selection, activeElement: { closest: () => null, matches: () => false }, contains: node => node === host,
    addEventListener: (name, callback) => listeners.set(name, callback), removeEventListener: name => listeners.delete(name) };
  const host = { isConnected: true, ownerDocument: page, contains: node => [host, anchor, focus].includes(node), matches: () => true };
  anchor.parentElement = { closest: () => host };
  const platform = { writeClipboardText: async request => writes.push(request) };
  const remove = installJSONExplorerClipboard(host, platform, () => {});
  const copy = () => runJSONExplorerClipboardCommand({ id: 'copy', platform, root: page });
  assert.equal(await copy(), true); assert.equal(writes[0].text, 'related data');
  page.activeElement.matches = () => true;
  assert.equal(await copy(), false); assert.equal(writes.length, 1); remove();
});
