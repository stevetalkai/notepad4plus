import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptActionFixture } from './scriptAppActionsTestSupport.js';

function packageFixture({ open = true, busy = false, rendered = false } = {}) {
  const fixture = scriptActionFixture('body');
  let state = { open, busy };
  fixture.props.scripts.packages = { open: rendered, busy: rendered };
  fixture.props.scripts.packageController = { getSnapshot: () => state };
  fixture.calls.closePackage = 0;
  fixture.props.scripts.actions.closePackage = () => { fixture.calls.closePackage++; };
  fixture.field.closest = selector => selector === '.script-package-import-dialog' ? {} : null;
  return { ...fixture, setState: next => { state = next; } };
}

test('close uses live package state before React renders and only dismisses the import confirmation', async () => {
  const fixture = packageFixture();
  await fixture.action('close');
  assert.equal(fixture.calls.closePackage, 1);
  assert.equal(fixture.calls.closePanel + fixture.calls.closeReport + fixture.calls.closeBody, 0);
});

test('native picking or writing blocks close and quit even before the busy view renders', async () => {
  const fixture = packageFixture({ open: false, busy: true });
  for (const id of ['close', 'quit', 'uppercase', 'save', 'new', 'activate-tab', 'scripts', 'copy']) await fixture.action(id);
  assert.equal(fixture.calls.closePackage + fixture.calls.closeBody + fixture.calls.bodyMutations
    + fixture.calls.prepareQuit + fixture.calls.destroy, 0);
  assert.deepEqual(fixture.calls.textFieldClipboard, []);
  assert.deepEqual(fixture.calls.bodyCommands, []);
});

test('confirmation commands only copy and select its readonly source, never mutate the body or source', async () => {
  const fixture = packageFixture();
  await fixture.action('copy');
  await fixture.action('select-all');
  assert.deepEqual(fixture.calls.textFieldClipboard, ['copy']);
  assert.equal(fixture.calls.clipboardWrites.length, 1);
  assert.equal(fixture.field.selectionStart, 0);
  assert.equal(fixture.field.selectionEnd, fixture.field.value.length);
  for (const id of ['cut', 'paste', 'uppercase', 'save', 'new', 'quit', 'find', 'replace']) await fixture.action(id);
  assert.deepEqual(fixture.calls.textFieldClipboard, ['copy']);
  assert.deepEqual(fixture.calls.bodyClipboard, []);
  assert.equal(fixture.calls.bodyMutations + fixture.calls.prepareQuit + fixture.calls.destroy, 0);
});

test('a stale focus in the script panel or body cannot receive package confirmation clipboard commands', async () => {
  const fixture = packageFixture();
  fixture.field.closest = () => null;
  await fixture.action('copy');
  await fixture.action('select-all');
  assert.deepEqual(fixture.calls.textFieldClipboard, []);
  assert.deepEqual(fixture.calls.bodyClipboard, []);
  assert.equal(fixture.field.selectionStart, 2);
});

test('busy confirmation refuses close but the same confirmed form can close after the write ends', async () => {
  const fixture = packageFixture({ busy: true });
  await fixture.action('close');
  assert.equal(fixture.calls.closePackage, 0);
  fixture.setState({ open: true, busy: false });
  await fixture.action('close');
  assert.equal(fixture.calls.closePackage, 1);
});
