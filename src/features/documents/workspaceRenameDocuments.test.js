import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './documentTestSupport.js';
import { captureRenameDocuments } from './workspaceRenameDocuments.js';
import { deferred } from '../workspace/workspaceTestSupport.js';

test('metadata-only updates use captured document and model identity and never overwrite a newer path or content version', t => {
  const { session, id } = setup(); t.after(() => session.dispose());
  const entry = session.entries.get(id); Object.assign(entry.metadata, { name: 'old.txt', path: '/old.txt', version: 'v1' });
  const captured = captureRenameDocuments(session);
  const update = { id, oldPath: '/old.txt', path: '/new.txt', name: 'new.txt', version: 'v1' };
  entry.metadata.path = '/user-save-as.txt';
  assert.deepEqual(session.applyWorkspaceRenameDocuments([update], captured).applied, []);
  entry.metadata.path = '/old.txt'; entry.metadata.version = 'v2';
  assert.equal(session.applyWorkspaceRenameDocuments([update], captured).errors[0].code, 'documentChanged');
  assert.equal(entry.metadata.name, 'old.txt'); assert.equal(entry.metadata.version, 'v2');
  entry.metadata.version = 'v1'; entry.buffer = { ...entry.buffer };
  assert.deepEqual(session.applyWorkspaceRenameDocuments([update], captured).applied, []);
});

test('a manual save delayed by rename is not applied to a later document reusing the same ID', async t => {
  const { session, id, platform } = setup(); t.after(() => session.dispose());
  const gate = deferred(), renamed = session.runFileRename(() => gate.promise), saved = session.save(id);
  let calls = 0; platform.saveDocument = async () => { calls += 1; return null; };
  session.remove(id); session.add({ id, name: 'replacement', text: 'new' });
  gate.resolve(); await renamed; assert.equal(await saved, false); assert.equal(calls, 0);
});

test('rename path publication is a single update for multiple models and preserves saved baselines and navigation', t => {
  const { session, id } = setup(); t.after(() => session.dispose());
  session.add({ id: 'two', name: 'two.txt', path: '/old/two.txt', text: 'two', version: 'v2' });
  const one = session.entries.get(id); Object.assign(one.metadata, { path: '/old/one.txt', name: 'one.txt', version: 'v1' });
  const two = session.entries.get('two'), captured = captureRenameDocuments(session);
  const initial = [one.savedVersion, two.savedVersion], navigation = [...session.navigationHistory.entries];
  let updates = 0; const unsub = session.subscribe(() => { updates += 1; });
  assert.deepEqual(session.applyWorkspaceRenameDocuments([
    { id, oldPath: '/old/one.txt', path: '/new/one.txt', name: 'one.txt', version: 'v1' },
    { id: 'two', oldPath: '/old/two.txt', path: '/new/two.txt', name: 'two.txt', version: 'v2' },
  ], captured).applied, [id, 'two']); unsub();
  assert.equal(updates, 1); assert.equal(session.activeId, 'two');
  assert.deepEqual([one.savedVersion, two.savedVersion], initial);
  assert.deepEqual(session.navigationHistory.entries, navigation);
  assert.equal(one.metadata.dirty, false); assert.equal(two.metadata.dirty, false);
});
