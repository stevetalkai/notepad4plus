import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptActionFixture } from '../scripts/scriptAppActionsTestSupport.js';

test('actual native copy uses selected explorer text; readonly explorer commands never edit the document', async () => {
  const fixture = scriptActionFixture('body'), host = { isConnected: true, contains: () => true };
  // A JSON pane is never inside the Markdown preview host.
  const anchor = { nodeType: 1, closest: selector => (selector === '[data-markdown-preview]' ? null : host) };
  fixture.page.contains = value => value === host;
  fixture.page.getSelection = () => ({ isCollapsed: false, rangeCount: 1, anchorNode: anchor, focusNode: anchor,
    toString: () => 'JSON 值😀' });
  fixture.field.tagName = 'SECTION';
  fixture.field.closest = selector => selector === '.json-preview-pane' ? host : null;
  await fixture.action('copy');
  assert.deepEqual(fixture.calls.clipboardWrites, [{ text: 'JSON 值😀', columnBlockLineCount: null }]);
  for (const id of ['cut', 'paste', 'undo', 'spaces-to-tabs', 'format', 'find']) await fixture.action(id);
  assert.equal(fixture.calls.bodyMutations, 0); assert.deepEqual(fixture.calls.bodyCommands, []);
  assert.deepEqual(fixture.calls.bodyClipboard, []); assert.equal(fixture.bodyText, '    original body');
});

test('actual preview entry uses explicit primary and refuses comparison or stale palette targets', async () => {
  const calls = [], fixture = scriptActionFixture('body', {
    focus: { select: mode => calls.push(['mode', mode]) },
    jsonPreview: { controller: { toggle: id => { calls.push(['toggle', id]); return true; }, close: () => calls.push(['close']) } },
  });
  await fixture.action('preview', 'body');
  assert.deepEqual(calls, [['mode', 'normal'], ['toggle', 'body']]);
  fixture.props.comparison.comparison = {}; await fixture.action('preview', 'body'); assert.equal(calls.length, 2);
  fixture.props.comparison.comparison = null;
  await fixture.action('preview', 'other', { capturedTarget: { documentId: 'other', model: fixture.model } });
  assert.equal(calls.length, 2);
});
