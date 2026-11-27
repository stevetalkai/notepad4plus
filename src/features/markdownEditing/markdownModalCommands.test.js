import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMarkdownModalCommand } from './markdownModalCommands.js';
import { scriptActionFixture } from '../scripts/scriptAppActionsTestSupport.js';

test('an open Markdown form owns close, selection and clipboard commands and blocks file/body actions', async () => {
  let closed = 0, selected = 0, copied;
  const field = { tagName: 'INPUT', value: 'link😀', selectionStart: 0, selectionEnd: 4, isConnected: true,
    closest: selector => selector === '[data-markdown-editing-dialog]', select: () => selected++ };
  const options = { editing: { controller: { getSnapshot: () => ({ linkDialog: {} }), closeDialog: () => closed++ } },
    root: { activeElement: field }, platform: { writeClipboardText: async value => { copied = value.text; } } };
  assert.equal(await handleMarkdownModalCommand({ ...options, id: 'copy' }), true);
  assert.equal(copied, 'link');
  assert.equal(await handleMarkdownModalCommand({ ...options, id: 'select-all' }), true);
  assert.equal(selected, 1);
  for (const id of ['save', 'new', 'activate-tab', 'uppercase', 'find']) {
    assert.equal(await handleMarkdownModalCommand({ ...options, id }), true);
  }
  await handleMarkdownModalCommand({ ...options, id: 'close' }); assert.equal(closed, 1);
  assert.equal(await handleMarkdownModalCommand({ id: 'save', root: {}, platform: {} }), false);
});

test('inspection copy uses only text selected inside the report; close cancels the report', async () => {
  let closed = 0, copied, inside = true;
  const node = {}, options = { inspection: { controller: { getSnapshot: () => ({ open: true }), close: () => closed++ } },
    root: { querySelector: () => ({ contains: () => inside }),
      getSelection: () => ({ rangeCount: 1, anchorNode: node, focusNode: node, toString: () => 'Missing heading' }) },
    platform: { writeClipboardText: async value => { copied = value.text; } } };
  await handleMarkdownModalCommand({ ...options, id: 'copy' }); assert.equal(copied, 'Missing heading');
  copied = null; inside = false;
  await handleMarkdownModalCommand({ ...options, id: 'copy' }); assert.equal(copied, null);
  assert.equal(await handleMarkdownModalCommand({ ...options, id: 'paste' }), true);
  await handleMarkdownModalCommand({ ...options, id: 'close' }); assert.equal(closed, 1);
});

test('the real application dispatcher keeps Markdown dialogs from changing or closing the document', async () => {
  let open = true;
  const fixture = scriptActionFixture(null, { markdownEditing: { controller: {
    getSnapshot: () => ({ tableDialog: open ? {} : null }), closeDialog: () => { open = false; },
  } } });
  for (const id of ['uppercase', 'save', 'activate-tab', 'new', 'paste']) await fixture.action(id);
  assert.equal(fixture.calls.bodyMutations, 0);
  assert.equal(fixture.calls.closeBody, 0);
  assert.deepEqual(fixture.calls.bodyClipboard, []);
  await fixture.action('close');
  assert.equal(open, false); assert.equal(fixture.calls.closeBody, 0);
});
