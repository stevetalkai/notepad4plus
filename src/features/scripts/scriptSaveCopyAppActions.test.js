import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptActionFixture } from './scriptAppActionsTestSupport.js';

function saveCopyFixture({ saving = false, inside = true } = {}) {
  const fixture = scriptActionFixture('body');
  fixture.props.scripts.saveCopy = { open: true, saving };
  fixture.field.closest = selector => inside && selector === '.script-save-copy-dialog' ? {} : null;
  return fixture;
}

test('native close dismisses the save-copy form and never closes the script panel or document', async () => {
  const fixture = saveCopyFixture();
  await fixture.action('close');
  assert.equal(fixture.calls.closeSaveCopy, 1);
  assert.equal(fixture.calls.closePanel + fixture.calls.closeReport + fixture.calls.closeBody, 0);
});

test('native close cannot dismiss a save-copy form while saving', async () => {
  const fixture = saveCopyFixture({ saving: true });
  await fixture.action('close');
  assert.equal(fixture.calls.closeSaveCopy + fixture.calls.closeBody, 0);
});

test('save-copy form only handles clipboard commands for a field inside that form', async () => {
  const fixture = saveCopyFixture();
  await fixture.action('copy');
  assert.deepEqual(fixture.calls.textFieldClipboard, ['copy']);
  assert.equal(fixture.calls.clipboardWrites.length, 1);
  assert.deepEqual(fixture.calls.bodyClipboard, []);
  fixture.field.closest = () => null;
  await fixture.action('copy');
  assert.equal(fixture.calls.clipboardWrites.length, 1);
});

test('save-copy select-all selects only its input while document editing and navigation stay blocked', async () => {
  const fixture = saveCopyFixture();
  await fixture.action('select-all');
  assert.equal(fixture.field.selectionStart, 0);
  assert.equal(fixture.field.selectionEnd, fixture.field.value.length);
  for (const id of ['uppercase', 'save', 'new', 'quit', 'scripts', 'activate-tab', 'find', 'replace']) await fixture.action(id);
  assert.equal(fixture.calls.bodyMutations + fixture.calls.closeBody + fixture.calls.prepareQuit + fixture.calls.destroy, 0);
  assert.deepEqual(fixture.calls.bodyCommands, []);
});

test('quit waits for confirmed library persistence before preparing documents and destroying the window', async () => {
  const fixture = scriptActionFixture('body');
  let complete;
  fixture.props.scripts.actions.flushLibrary = () => new Promise(resolve => { complete = resolve; });
  const quitting = fixture.action('quit');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fixture.calls.prepareQuit + fixture.calls.destroy, 0);
  complete(true);
  await quitting;
  assert.equal(fixture.calls.prepareQuit, 1);
  assert.equal(fixture.calls.destroy, 1);
});

test('failed library persistence keeps the window and documents open on quit', async () => {
  const fixture = scriptActionFixture('body');
  fixture.props.scripts.actions.flushLibrary = async () => false;
  await fixture.action('quit');
  assert.equal(fixture.calls.prepareQuit + fixture.calls.destroy, 0);
  assert.equal(fixture.calls.errors.length, 1);
  assert.equal(fixture.calls.errors[0].message, 'scriptLibraryWrite');
});
