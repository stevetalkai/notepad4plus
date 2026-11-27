import test from 'node:test';
import assert from 'node:assert/strict';
import { WorkspaceRenameOperations } from './WorkspaceRenameOperations.js';
import { DocumentSession } from '../documents/DocumentSession.js';
import { normalizedModel } from '../documents/undoableModelTestSupport.js';
import { harness, deferred, settle, root } from './workspaceTestSupport.js';

async function fixture(t) {
  const h = harness(), events = [], renameCalls = [], saveCalls = [];
  const file = { id: 'node-a', name: 'a.txt', path: '/generated/workspace-a/a.txt', isDirectory: false };
  h.trees.set('workspace-a:root', [file]); await h.pick();
  h.platform.listRecent = async () => [];
  h.platform.saveDocument = async request => {
    saveCalls.push(request);
    const metadata = session.entries.get(request.id).metadata;
    return { ...metadata, version: `saved-${saveCalls.length}` };
  };
  const session = new DocumentSession({ createBuffer: file => normalizedModel(file.text), platform: h.platform });
  session.add({ ...file, id: 'doc-a', text: 'original\n', version: 'v1', pinned: true });
  const response = () => ({ workspaceId: 'workspace-a', parentId: 'workspace-a:root',
    entry: { ...file, name: 'a.json', path: '/generated/workspace-a/a.json' },
    nodes: [{ ...file, name: 'a.json', path: '/generated/workspace-a/a.json' }],
    documents: [{ id: 'doc-a', oldPath: file.path, path: '/generated/workspace-a/a.json', name: 'a.json',
      version: session.entries.get('doc-a')?.metadata.version ?? 'v1' }], unchanged: false, confirmed: true, warning: null });
  h.platform.renameWorkspaceNode = async request => { renameCalls.push(request); const value = response();
    h.trees.set('workspace-a:root', [value.entry]); return value; };
  const controller = new WorkspaceRenameOperations({ workspace: h.store, session, onEvent: event => events.push(event) });
  t.after(() => { controller.dispose(); session.dispose(); h.store.dispose(); });
  return { ...h, session, controller, file, response, events, renameCalls, saveCalls };
}

test('a dirty pinned rename keeps its model, undo, encoding, manual language and active document', async t => {
  const h = await fixture(t), entry = h.session.entries.get('doc-a'), model = entry.buffer;
  model.preferredLanguage = 'go'; entry.metadata.encoding = 'utf-16-le'; entry.metadata.bom = true;
  model.pushStackElement(); model.pushEditOperations([], [{ range: model.getFullModelRange(), text: 'edited\n' }]); model.pushStackElement();
  h.session.add({ id: 'other', name: 'other.txt', text: 'other' });
  const savedVersion = entry.savedVersion, revision = entry.metadata.revision;
  const result = await h.controller.rename('node-a', '  a.json  ');
  assert.deepEqual(h.renameCalls, [{ workspaceId: 'workspace-a', nodeId: 'node-a', newName: 'a.json' }]);
  assert.equal(h.session.activeId, 'other'); assert.equal(entry.buffer, model);
  assert.equal(entry.metadata.path, '/generated/workspace-a/a.json'); assert.equal(entry.metadata.name, 'a.json');
  assert.equal(entry.savedVersion, savedVersion); assert.equal(entry.metadata.version, 'v1');
  assert.equal(entry.metadata.revision, revision); assert.equal(entry.metadata.dirty, true);
  assert.equal(entry.metadata.pinned, true); assert.equal(entry.metadata.encoding, 'utf-16-le');
  assert.equal(entry.metadata.bom, true); assert.equal(model.preferredLanguage, 'go');
  assert.equal(model.undo(), true); assert.equal(model.getValue(), 'original\n'); assert.equal(entry.metadata.dirty, false);
  assert.equal(result.newName, 'a.json'); assert.equal(h.events.length, 1);
});

test('all pending saves finish before rename and saves requested during rename use the returned name and current text', async t => {
  const h = await fixture(t), first = deferred(), move = deferred();
  h.platform.saveDocument = async request => { h.saveCalls.push(request);
    if (h.saveCalls.length === 1) await first.promise;
    return { id: request.id, name: request.name, path: h.session.entries.get(request.id).metadata.path,
      encoding: request.encoding, version: `saved-${h.saveCalls.length}` }; };
  const existing = h.session.save('doc-a');
  h.platform.renameWorkspaceNode = async request => { h.renameCalls.push(request); await move.promise;
    const result = h.response(); h.trees.set('workspace-a:root', [result.entry]); return result; };
  const renaming = h.controller.rename('node-a', 'a.json'); await settle();
  assert.equal(h.renameCalls.length, 0);
  const during = h.session.save('doc-a');
  assert.deepEqual(await h.session.save('doc-a', { automatic: true }), { saved: false, warning: null });
  first.resolve(); await existing; await settle(); assert.equal(h.renameCalls.length, 1);
  h.session.getBuffer('doc-a').setValue('typed during move');
  assert.equal(h.saveCalls.length, 1); move.resolve(); await renaming; assert.equal(await during, true);
  assert.equal(h.saveCalls[1].name, 'a.json'); assert.equal(h.saveCalls[1].version, 'saved-1');
  assert.equal(h.saveCalls[1].text, 'typed during move'); assert.equal(h.session.entries.get('doc-a').metadata.name, 'a.json');
  assert.equal(h.session.autoSavePauseCount, 0);
});

test('a failed pending save does not send rename and releases the save barrier', async t => {
  const h = await fixture(t), gate = deferred(), error = { code: 'externalChange' };
  h.platform.saveDocument = () => gate.promise;
  const saving = h.session.save('doc-a'), renamed = h.controller.rename('node-a', 'a.json');
  gate.reject(error); await assert.rejects(saving, value => value === error);
  await assert.rejects(renamed, value => value === error);
  assert.equal(h.renameCalls.length, 0); assert.equal(h.session.entries.get('doc-a').metadata.name, 'a.txt');
  assert.equal(h.session.fileRenamePending, null); assert.equal(h.session.autoSavePauseCount, 0);
});

test('a cancelled rename does not report a late failure from the save it was waiting for', async t => {
  const h = await fixture(t), gate = deferred(); h.platform.saveDocument = () => gate.promise;
  const saving = h.session.save('doc-a'), renamed = h.controller.rename('node-a', 'a.json');
  h.controller.cancel(); gate.reject({ code: 'externalChange' });
  await assert.rejects(saving, { code: 'externalChange' });
  assert.equal((await renamed).stale, true); assert.equal(h.renameCalls.length, 0); assert.equal(h.events.length, 0);
});

test('an automatic save and its already queued manual save complete before rename without waiting on the rename barrier', async t => {
  const h = await fixture(t), automatic = deferred();
  h.session.getBuffer('doc-a').setValue('automatic snapshot');
  h.platform.autoSaveDocument = async request => {
    h.saveCalls.push(request); await automatic.promise;
    return { document: { id: request.id, name: 'a.txt', path: h.file.path, encoding: 'utf-8', version: 'auto-v2' }, warning: null };
  };
  h.platform.saveDocument = async request => { h.saveCalls.push(request);
    return { id: request.id, name: request.name, path: h.file.path, encoding: request.encoding, version: 'manual-v3' }; };
  const auto = h.session.save('doc-a', { automatic: true });
  h.session.getBuffer('doc-a').setValue('newer manual snapshot');
  const manual = h.session.save('doc-a'), rename = h.controller.rename('node-a', 'a.json');
  await settle(); assert.equal(h.renameCalls.length, 0); automatic.resolve();
  await auto; assert.equal(await manual, true); await rename;
  assert.equal(h.saveCalls.length, 2); assert.equal(h.saveCalls[1].text, 'newer manual snapshot');
  assert.equal(h.saveCalls[1].version, 'auto-v2'); assert.equal(h.renameCalls.length, 1);
  assert.equal(h.session.entries.get('doc-a').metadata.version, 'manual-v3');
});

test('refreshing or folding the captured row while waiting for a save cancels the native call', async t => {
  for (const kind of ['refresh', 'fold']) {
    const h = await fixture(t), gate = deferred();
    const folder = { id: 'folder', name: 'folder', path: '/generated/workspace-a/folder', isDirectory: true };
    h.trees.set('workspace-a:root', [folder]); h.trees.set('folder', [h.file]);
    await h.store.refresh(); await h.store.toggleDirectory('folder');
    h.platform.saveDocument = async request => { await gate.promise; return { ...h.session.entries.get(request.id).metadata }; };
    const saving = h.session.save('doc-a'), target = h.controller.begin('node-a');
    const renaming = h.controller.rename('node-a', 'a.json', { target });
    if (kind === 'refresh') await h.store.refresh(); else await h.store.toggleDirectory('folder');
    gate.resolve(); await saving; assert.equal(await renaming, null); assert.equal(h.renameCalls.length, 0);
  }
});

test('a committed move updates matching documents even after switching roots without refreshing the new root or publishing old status', async t => {
  const h = await fixture(t), gate = deferred();
  h.platform.renameWorkspaceNode = async request => { h.renameCalls.push(request); await gate.promise; return h.response(); };
  const pending = h.controller.rename('node-a', 'a.json'); await settle();
  await h.pick(root('workspace-b')); const count = h.calls.length;
  h.session.getBuffer('doc-a').setValue('new draft while moving'); gate.resolve();
  const result = await pending;
  assert.equal(result.stale, true); assert.equal(h.events.length, 0); assert.equal(h.calls.length, count);
  assert.equal(h.session.entries.get('doc-a').metadata.path, '/generated/workspace-a/a.json');
  assert.equal(h.session.getBuffer('doc-a').getValue(), 'new draft while moving');
});

test('late native failure after cancel is stale, while current failure preserves paths and propagates', async t => {
  const h = await fixture(t), gate = deferred(), error = { code: 'readOnly' };
  h.platform.renameWorkspaceNode = () => gate.promise;
  const pending = h.controller.rename('node-a', 'a.json'); await settle(); h.controller.cancel(); gate.reject(error);
  assert.equal((await pending).stale, true); assert.equal(h.events.length, 0);
  h.platform.renameWorkspaceNode = async () => { throw error; };
  await assert.rejects(h.controller.rename('node-a', 'a.json'), value => value === error);
  assert.equal(h.session.entries.get('doc-a').metadata.path, h.file.path);
});

test('opaque document IDs distinguish matching display paths and never update a replaced model', async t => {
  const h = await fixture(t), gate = deferred();
  h.session.add({ id: 'different-native-id', path: h.file.path, name: 'a.txt', text: 'another real file', version: 'v1' });
  h.platform.renameWorkspaceNode = async () => { const result = h.response(); await gate.promise; return result; };
  const pending = h.controller.rename('node-a', 'a.json'); await settle();
  h.session.remove('doc-a'); h.session.add({ id: 'doc-a', path: h.file.path, name: 'a.txt', text: 'replacement', version: 'v1' });
  gate.resolve(); const result = await pending;
  assert.deepEqual(result.applied, []); assert.equal(h.session.entries.get('doc-a').metadata.path, h.file.path);
  assert.equal(h.session.entries.get('different-native-id').metadata.path, h.file.path);
});

test('confirmed partial moves use actual names and show warnings without a success event; unconfirmed moves apply nothing', async t => {
  for (const confirmed of [true, false]) {
    const h = await fixture(t), warning = { code: 'workspaceRenameIncomplete', detail: 'generated warning' };
    h.platform.renameWorkspaceNode = async () => ({ ...h.response(), confirmed, warning,
      entry: confirmed ? { ...h.file, name: '.actual-name', path: '/generated/workspace-a/.actual-name' } : h.file,
      nodes: confirmed ? [{ ...h.file, name: '.actual-name', path: '/generated/workspace-a/.actual-name' }] : [],
      documents: confirmed ? [{ id: 'doc-a', oldPath: h.file.path, path: '/generated/workspace-a/.actual-name', name: '.actual-name', version: 'v1' }] : [],
      affectedDocumentIds: ['doc-a'] });
    h.trees.set('workspace-a:root', { code: 'io' });
    const result = await h.controller.rename('node-a', 'requested.json');
    assert.equal(result.confirmed, confirmed); assert.equal(result.warning, warning); assert.equal(h.events.length, 0);
    assert.equal(h.session.entries.get('doc-a').metadata.name, confirmed ? '.actual-name' : 'a.txt');
    assert.equal(h.store.getNode('node-a').name, confirmed ? '.actual-name' : 'a.txt');
    assert.equal(result.refreshErrors.length, 1); assert.deepEqual(result.affectedDocumentIds, ['doc-a']);
  }
});

test('empty names, unchanged names, root nodes and stale captures do not issue disk writes', async t => {
  const h = await fixture(t), captured = h.controller.begin('node-a');
  assert.equal(await h.controller.rename('node-a', ' \n '), null);
  assert.equal(await h.controller.rename('node-a', 'a.txt'), null);
  await h.store.refresh(); assert.equal(await h.controller.rename('node-a', 'new.txt', { target: captured }), null);
  await assert.rejects(h.controller.rename('workspace-a:root', 'new'), { code: 'workspaceNodeUnavailable' });
  assert.equal(h.renameCalls.length, 0);
});

test('late malformed results cannot publish a failure into a newer root', async t => {
  const h = await fixture(t), gate = deferred(); h.platform.renameWorkspaceNode = () => gate.promise;
  const pending = h.controller.rename('node-a', 'a.json'); await settle(); await h.pick(root('workspace-b'));
  gate.resolve({}); const result = await pending; assert.equal(result.stale, true); assert.equal(h.events.length, 0);
});
