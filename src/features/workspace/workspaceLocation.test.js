import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../documents/documentTestSupport.js';
import { deferred, harness, node, page, root, settle } from './workspaceTestSupport.js';

async function fixture() {
  const h = harness(), a = root();
  const document = { id: 'document', path: '/generated/workspace-a/folder/deep/target.txt', name: 'target.txt',
    text: '用户未保存的正文', version: 'v1' };
  const documents = setup(); documents.session.add(document);
  h.trees.set(a.rootId, [node('folder', true), node('other', true)]);
  h.trees.set('folder', [node('deep', true)]);
  h.trees.set('other', Array.from({ length: 401 }, (_, index) => node(`other-${index}`)));
  await h.pick(a); await h.store.toggleDirectory('other'); await h.store.loadMore('other');
  const target = { ...node('target'), path: document.path, name: document.name };
  const deepEntries = [...Array.from({ length: 220 }, (_, index) => node(`child-${index}`)), target];
  const reveal = { workspaceId: a.id, nodeId: target.id,
    ancestorDirectoryIds: [a.rootId, 'folder', 'deep'], directories: [
      page({ directoryId: a.rootId, visibleCount: 200 }, h.trees.get(a.rootId)),
      page({ directoryId: 'folder', visibleCount: 200 }, h.trees.get('folder')),
      page({ directoryId: 'deep', visibleCount: 400 }, deepEntries),
    ] };
  const calls = [];
  h.platform.revealWorkspaceDocument = async (request) => { calls.push(request); return reveal; };
  return { ...h, ...documents, platform: h.platform, a, target, reveal, calls,
    locate: (options = {}) => h.store.revealDocument(document.id, { session: documents.session, ...options }) };
}

test('locating loads collapsed ancestors and a target beyond the first 200 rows without changing documents or other pages', async () => {
  const f = await fixture(), currentRoot = f.store.capture();
  const entry = f.session.entries.get('document');
  entry.buffer.setValue('尚未保存的编辑');
  const before = { ...entry.metadata }, model = entry.buffer, activeId = f.session.activeId;
  const located = await f.locate();
  assert.deepEqual(located, { nodeId: 'target', token: 1, name: 'target.txt' });
  assert.equal(f.store.capture(), currentRoot);
  assert.equal(f.store.getNode('target').path, entry.metadata.path);
  assert.equal(f.store.getSnapshot().expanded.has('folder'), true);
  assert.equal(f.store.getSnapshot().expanded.has('deep'), true);
  assert.equal(f.store.getSnapshot().expanded.has('other'), true);
  assert.equal(f.store.getSnapshot().directories.other.requestedCount, 400);
  assert.equal(f.store.getSnapshot().directories.deep.entries.length, 221);
  assert.deepEqual(f.calls[0].requestedCounts.find((item) => item.directoryId === 'other'), { directoryId: 'other', visibleCount: 400 });
  assert.equal(entry.buffer, model);
  assert.deepEqual(entry.metadata, before);
  assert.equal(f.session.activeId, activeId);
  const repeated = await f.locate();
  assert.equal(repeated.nodeId, located.nodeId);
  assert.equal(repeated.token, 2);
});

test('cancelled and replaced-root replies cannot expand or select the former target', async () => {
  for (const race of ['cancel', 'root', 'close']) {
    const f = await fixture(), waiting = deferred(); let cancelled = false;
    f.platform.revealWorkspaceDocument = () => waiting.promise;
    const locating = f.locate({ isCancelled: () => cancelled });
    if (race === 'cancel') cancelled = true;
    else f.store.replaceRoot(race === 'close' ? null : root('workspace-b'));
    waiting.resolve(f.reveal);
    assert.equal(await locating, null);
    assert.equal(f.store.getSnapshot().revealRequest, null);
    assert.equal(f.store.getSnapshot().expanded.has('deep'), false);
  }
});

test('a newer locate request wins even when an earlier native call completes later', async () => {
  const f = await fixture(), waiting = deferred(); let first = true;
  f.platform.revealWorkspaceDocument = async () => {
    if (first) { first = false; return waiting.promise; }
    return f.reveal;
  };
  const earlier = f.locate();
  const later = await f.locate();
  waiting.resolve({ ...f.reveal, nodeId: 'wrong-target' });
  assert.equal(await earlier, null);
  assert.equal(f.store.getSnapshot().revealRequest, later);
});

test('a save-as, edit or model replacement while locating preserves the tree and rejects the old document target', async () => {
  for (const race of ['path', 'version', 'edit', 'model']) {
    const f = await fixture(), waiting = deferred(), before = f.store.getSnapshot().directories;
    f.platform.revealWorkspaceDocument = () => waiting.promise;
    const locating = f.locate(), entry = f.session.entries.get('document');
    if (race === 'path') entry.metadata.path = '/elsewhere/saved.txt';
    else if (race === 'version') entry.metadata.version = 'v2';
    else if (race === 'edit') entry.buffer.setValue('新编辑');
    else entry.buffer = f.buffer;
    waiting.resolve(f.reveal);
    await assert.rejects(locating, (error) => error.code === 'documentChanged');
    assert.equal(f.store.getSnapshot().directories, before);
    assert.equal(f.store.getSnapshot().revealRequest, null);
  }
});

test('requested page growth during locate repeats with the new count instead of reducing loaded rows', async () => {
  const f = await fixture(), waiting = deferred(); let count = 0;
  f.platform.revealWorkspaceDocument = async (request) => {
    f.calls.push(request);
    return ++count === 1 ? waiting.promise : f.reveal;
  };
  const locating = f.locate();
  await f.store.loadMore('other');
  waiting.resolve(f.reveal);
  await locating;
  assert.equal(count, 2);
  assert.equal(f.calls[1].requestedCounts.find((item) => item.directoryId === 'other').visibleCount, 600);
  assert.equal(f.store.getSnapshot().directories.other.requestedCount, 600);
  assert.equal(f.store.getSnapshot().directories.other.entries.length, 401);
});

test('an earlier directory request cannot overwrite the larger located page', async () => {
  const f = await fixture(), waiting = deferred();
  await f.store.toggleDirectory('folder');
  f.trees.set('deep', (request) => waiting.promise.then(() => page(request, [node('old-page')])));
  const opening = f.store.toggleDirectory('deep'); await settle();
  await f.locate();
  waiting.resolve(); await opening;
  assert.equal(f.store.getNode('target').id, 'target');
  assert.equal(f.store.getSnapshot().directories.deep.entries.length, 221);
  assert.equal(f.store.getSnapshot().directories.deep.requestedCount, 221);
});

test('unsaved documents and native missing/outside-root errors leave expansion unchanged', async () => {
  const f = await fixture(), before = f.store.getSnapshot().expanded;
  await assert.rejects(f.store.revealDocument(f.id, { session: f.session }), (error) => error.code === 'fileRequired');
  const error = { code: 'workspaceNodeUnavailable', detail: 'missing file' };
  f.platform.revealWorkspaceDocument = async () => { throw error; };
  await assert.rejects(f.locate(), (value) => value === error);
  assert.equal(f.store.getSnapshot().expanded, before);
  assert.equal(f.store.getSnapshot().revealRequest, null);
});

test('a target disappearing from the returned ancestor pages does not replace a valid cached tree', async () => {
  const f = await fixture(), before = f.store.getSnapshot();
  f.platform.revealWorkspaceDocument = async () => ({ ...f.reveal, nodeId: 'removed-file' });
  await assert.rejects(f.locate(), (error) => error.code === 'workspaceNodeUnavailable');
  assert.equal(f.store.getSnapshot(), before);
  assert.equal(f.store.directories, before.directories);
  assert.equal(f.store.expanded, before.expanded);
});
