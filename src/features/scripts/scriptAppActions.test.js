import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptActionFixture } from './scriptAppActionsTestSupport.js';
import { editorCommands } from '../editor/commandCatalog.js';

function untouchedBody(f) {
  assert.equal(f.calls.bodyMutations, 0); assert.equal(f.bodyText, '    original body');
  assert.equal(f.calls.closeBody, 0); assert.deepEqual(f.calls.bodyClipboard, []);
}

test('a pending share blocks native menu actions before code editing or closing is dispatched', async () => {
  const f = scriptActionFixture('code');
  let sharing = true;
  f.props.scripts.shareController = { protected: () => sharing };
  for (const id of ['paste', 'uppercase', 'close', 'save']) await f.action(id);
  assert.equal(f.calls.closePanel, 0);
  assert.deepEqual(f.calls.textFieldClipboard, []);
  assert.deepEqual(f.calls.bodyCommands, []);
  untouchedBody(f);
  sharing = false;
  await f.action('close');
  assert.equal(f.calls.closePanel, 1);
});

test('actual app close command in script code closes only its panel', async () => {
  const f = scriptActionFixture('code');
  await f.action('close');
  assert.equal(f.calls.closePanel, 1); assert.equal(f.calls.closeReport, 0); assert.equal(f.calls.closePreview, 0);
  assert.deepEqual(f.calls.errors, []); untouchedBody(f);
});

test('actual app close command in report textarea closes only the report', async () => {
  const f = scriptActionFixture('report');
  await f.action('close');
  assert.equal(f.calls.closeReport, 1); assert.equal(f.calls.closePanel, 0); assert.equal(f.calls.closePreview, 0);
  assert.deepEqual(f.calls.errors, []); untouchedBody(f);
});

test('actual report guard consumes body editing commands without even dispatching to the body', async () => {
  assert.ok(editorCommands.some(command => command.id === 'spaces-to-tabs' && command.write));
  const f = scriptActionFixture('report');
  for (const id of ['spaces-to-tabs', 'uppercase', 'delete-line', 'find', 'replace']) await f.action(id);
  assert.deepEqual(f.calls.bodyCommands, []); assert.equal(f.calls.focuses, 0);
  assert.deepEqual(f.calls.errors, []); untouchedBody(f);
});

test('report native copy reaches the real textfield handler and copies readonly UTF16 selection', async () => {
  const f = scriptActionFixture('report');
  assert.equal(f.field.readOnly, true);
  await f.action('copy');
  assert.deepEqual(f.calls.textFieldClipboard, ['copy']);
  assert.deepEqual(f.calls.clipboardWrites, [{ text: '😀' }]);
  assert.equal(f.field.value, '报告😀正文'); assert.equal(f.page.activeElement, f.field);
  assert.deepEqual(f.calls.errors, []); untouchedBody(f);
});

test('readonly report cut and paste errors never continue into body clipboard operations', async () => {
  const f = scriptActionFixture('report');
  await f.action('cut'); await f.action('paste');
  assert.deepEqual(f.calls.textFieldClipboard, ['cut', 'paste']);
  assert.deepEqual(f.calls.clipboardWrites, []); assert.equal(f.calls.errors.length, 2);
  assert.equal(f.field.value, '报告😀正文'); untouchedBody(f);
});

test('copy on a report button cannot fall back to copying or cutting a body selection', async () => {
  const f = scriptActionFixture('report'); f.field.tagName = 'BUTTON';
  for (const id of ['copy', 'cut', 'paste']) await f.action(id);
  assert.deepEqual(f.calls.textFieldClipboard, ['copy', 'cut', 'paste']);
  assert.deepEqual(f.calls.clipboardWrites, []); untouchedBody(f);
});

test('close outside script surfaces still reaches the normal body close path', async () => {
  const f = scriptActionFixture('body');
  await f.action('close');
  assert.equal(f.calls.closeBody, 1); assert.equal(f.calls.closePanel, 0); assert.equal(f.calls.closeReport, 0);
  assert.equal(f.calls.bodyMutations, 0); assert.deepEqual(f.calls.errors, []);
});

test('a real body editing control proves report tests are not passing because of a global busy guard', async () => {
  const f = scriptActionFixture('body');
  await f.action('spaces-to-tabs');
  assert.deepEqual(f.calls.bodyCommands, ['spaces-to-tabs']); assert.equal(f.calls.bodyMutations, 1);
  assert.equal(f.bodyText, '\toriginal body'); assert.equal(f.calls.closeBody, 0);
  assert.deepEqual(f.calls.errors, []);
});
