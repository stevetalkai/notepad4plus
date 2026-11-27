import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptActionFixture } from './scriptAppActionsTestSupport.js';

function previewFixture() {
  const f = scriptActionFixture('body');
  f.props.scripts.controller.getSnapshot = () => ({ preview: { valid: true } });
  return f;
}

test('native preview actions cannot edit or copy from the hidden document', async () => {
  const f = previewFixture();
  for (const id of ['copy', 'cut', 'paste', 'undo', 'redo', 'select-all', 'format-document']) await f.action(id);
  assert.deepEqual(f.calls.bodyClipboard, []); assert.deepEqual(f.calls.bodyCommands, []);
  assert.deepEqual(f.calls.clipboardWrites, []); assert.equal(f.calls.bodyMutations, 0);
  await f.action('close'); assert.equal(f.calls.closePreview, 1); assert.equal(f.calls.closeBody, 0);
});

test('native Copy dispatches the selected preview text through the real helper once', async () => {
  const f = previewFixture(), node = { nodeType: 3 };
  const host = { isConnected: true, contains: candidate => candidate === node || candidate === host,
    closest: () => null, matches: selector => selector === '[data-side-by-side-diff]' };
  node.parentElement = { closest: () => host };
  f.page.contains = candidate => candidate === host;
  f.page.activeElement = host;
  f.page.getSelection = () => ({ isCollapsed: false, rangeCount: 1, anchorNode: node, focusNode: node,
    toString: () => 'selected 中文😀' });
  await f.action('copy');
  assert.deepEqual(f.calls.clipboardWrites, [{ text: 'selected 中文😀', columnBlockLineCount: null }]);
  assert.deepEqual(f.calls.bodyClipboard, []); assert.equal(f.calls.bodyMutations, 0);
});

test('native Copy failure reports an error while retaining the document and preview', async () => {
  const f = previewFixture();
  f.page.getSelection = () => { throw { code: 'clipboardWrite' }; };
  await f.action('copy');
  assert.equal(f.calls.errors.length, 1);
  assert.equal(f.calls.errors[0].type, 'error'); assert.equal(f.calls.errors[0].message, 'clipboardWrite');
  assert.ok(f.props.scripts.controller.getSnapshot().preview);
  assert.equal(f.calls.bodyMutations, 0); assert.equal(f.calls.closePreview, 0);
});
