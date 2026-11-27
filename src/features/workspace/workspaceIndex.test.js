import test from 'node:test';
import assert from 'node:assert/strict';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { WorkspaceStore } from './WorkspaceStore.js';
import { deferred, harness, node, page, root, settle } from './workspaceTestSupport.js';

const metadata = (workspaceId, revision = 1, extra = {}) => ({ workspaceId, revision,
  isScanning: false, indexedCount: 1, limit: 50_000, isTruncated: false, extensions: ['txt'], warnings: [], ...extra });
function indexedHarness() {
  const h = harness();
  const reads = [], searches = [];
  let listener, listening = 0, released = 0;
  h.platform.readWorkspaceIndex = async (request) => { reads.push(request); return metadata(request.workspaceId); };
  h.platform.findWorkspaceFiles = async (request) => {
    searches.push(request);
    return { workspaceId: request.workspaceId, revision: request.revision ?? 1, entries: [],
      offset: request.offset, total: 0, hasMore: false, isTruncated: false };
  };
  h.platform.onWorkspaceIndexChange = async (callback) => { listener = callback; listening++; return () => released++; };
  return { ...h, reads, searches, event: (value) => listener(value), counts: () => ({ listening, released }) };
}

test('opening starts the bounded path index without delaying the root or reading documents', async () => {
  const h = indexedHarness(), scan = deferred();
  h.platform.readWorkspaceIndex = () => scan.promise;
  await h.pick();
  assert.equal(h.store.getSnapshot().root.id, root().id);
  assert.equal(h.store.getSnapshot().index.loading, true);
  const watch = { code: 'workspaceWatch', detail: 'notifications unavailable' };
  const io = { code: 'permission', detail: '/generated/denied' };
  scan.resolve(metadata(root().id, 3, { indexedCount: 50_000, isTruncated: true,
    extensions: ['json', 'txt'], warnings: [watch, io] }));
  await settle();
  const state = h.store.getSnapshot();
  assert.equal(state.index.limit, 50_000);
  assert.equal(state.index.isTruncated, true);
  assert.deepEqual(state.index.extensions, ['json', 'txt']);
  assert.deepEqual(state.scanErrors, [io]);
  assert.equal(state.watchWarning, watch);
  assert.equal(state.index.loading, false);
});

test('read and rebuild merge duplicates; failed rebuilding retains usable index and is retryable', async () => {
  const h = indexedHarness(); await h.pick(); await settle();
  const waiting = deferred(); h.platform.readWorkspaceIndex = () => waiting.promise;
  const rebuilding = h.store.refreshIndex();
  assert.equal(h.store.refreshIndex(), rebuilding);
  assert.equal(h.store.readIndex(), rebuilding);
  const failure = { code: 'workspaceWatch', detail: 'failed to restart' };
  waiting.reject(failure);
  await assert.rejects(rebuilding, (error) => error === failure);
  assert.equal(h.store.getSnapshot().index.indexedCount, 1);
  assert.equal(h.store.getSnapshot().index.loading, false);
  h.platform.readWorkspaceIndex = async (request) => { h.reads.push(request); return metadata(request.workspaceId, 2); };
  await h.store.refreshIndex();
  assert.equal(h.reads.at(-1).rebuild, true);
  assert.equal(h.store.getSnapshot().index.error, null);
});

test('events accept scanning changes at the same revision and ignore old roots and older revisions', async () => {
  const h = indexedHarness(); await h.pick(); await settle();
  h.event(metadata(root().id, 2, { isScanning: true }));
  assert.equal(h.store.getSnapshot().index.isScanning, true);
  h.event(metadata(root().id, 2, { isScanning: false, indexedCount: 8 }));
  h.event(metadata(root().id, 1, { indexedCount: 0, treeChanged: true }));
  assert.equal(h.store.getSnapshot().index.indexedCount, 8);
  assert.equal(h.calls.length, 1);
  await h.pick(root('workspace-b')); await settle();
  h.event(metadata(root().id, 99, { treeChanged: true }));
  assert.equal(h.store.getSnapshot().index.workspaceId, 'workspace-b');
  assert.equal(h.calls.length, 2);
});

test('a structural event arriving during refresh causes another pass and preserves loaded page lengths', async () => {
  const h = indexedHarness(), a = root();
  h.trees.set(a.rootId, [node('folder', true)]); await h.pick(a); await settle();
  h.trees.set('folder', Array.from({ length: 450 }, (_, index) => node(`old-${index}`)));
  await h.store.toggleDirectory('folder'); await h.store.loadMore('folder');
  const capturedRoot = h.store.capture(), waiting = deferred();
  let rootReads = 0;
  h.trees.set(a.rootId, (request) => {
    rootReads++;
    return rootReads === 1 ? waiting.promise.then(() => page(request, [node('folder', true)]))
      : page(request, [node('folder', true)]);
  });
  h.event(metadata(a.id, 2, { treeChanged: true })); await settle();
  h.trees.set('folder', Array.from({ length: 451 }, (_, index) => node(`new-${index}`)));
  h.event(metadata(a.id, 3, { treeChanged: true }));
  waiting.resolve();
  await h.store.indexState.treeRequest.promise;
  assert.equal(rootReads, 2);
  assert.equal(h.store.capture(), capturedRoot);
  assert.equal(h.store.getSnapshot().expanded.has('folder'), true);
  assert.equal(h.store.getSnapshot().directories.folder.requestedCount, 400);
  assert.equal(h.store.getSnapshot().directories.folder.entries[0].id, 'new-0');
});

test('the first structural event during manual refresh forces a new read after its old result', async () => {
  const h = indexedHarness(), a = root(), waiting = deferred();
  h.trees.set(a.rootId, [node('old-file')]); await h.pick(a); await settle();
  h.trees.set(a.rootId, (request) => waiting.promise.then(() => page(request, [node('old-file')])));
  const before = h.calls.length, manual = h.store.refresh(); await settle();
  h.trees.set(a.rootId, [node('new-file')]);
  h.event(metadata(a.id, 2, { treeChanged: true }));
  const automatic = h.store.indexState.treeRequest.promise;
  waiting.resolve(); await manual; await automatic;
  assert.equal(h.calls.length - before, 2);
  assert.equal(h.store.getNode('old-file'), null);
  assert.equal(h.store.getNode('new-file').id, 'new-file');
});

test('late index reads cannot overwrite a newer event or a replacement root', async () => {
  const h = indexedHarness(); await h.pick(); await settle();
  const waiting = deferred(); h.platform.readWorkspaceIndex = () => waiting.promise;
  const reading = h.store.readIndex(); await settle();
  h.event(metadata(root().id, 5, { indexedCount: 5 }));
  waiting.resolve(metadata(root().id, 4));
  assert.equal(await reading, null);
  assert.equal(h.store.getSnapshot().index.indexedCount, 5);
  const second = deferred(); h.platform.readWorkspaceIndex = () => second.promise;
  const late = h.store.readIndex(); await settle();
  h.store.replaceRoot(root('workspace-b'));
  second.resolve(metadata(root().id, 10));
  assert.equal(await late, null);
  assert.equal(h.store.getSnapshot().index.workspaceId, 'workspace-b');
});

test('search pages retain native totals and stop after cancellation, root replacement or index revision change', async () => {
  const h = indexedHarness(); await h.pick(); await settle();
  const entries = Array.from({ length: 200 }, (_, index) => ({ id: `indexed-${index}`, name: `${index}.txt`,
    path: `/generated/deep/${index}.txt`, relativePath: `deep/${index}.txt` }));
  h.platform.findWorkspaceFiles = async (request) => ({ workspaceId: request.workspaceId, revision: 1,
    entries, total: 401, offset: request.offset, hasMore: true, isTruncated: true });
  const result = await h.store.search({ query: 'deep', offset: 200 });
  assert.equal(result.entries.length, 200);
  assert.equal(result.total, 401);
  assert.equal(result.offset, 200);
  assert.equal(result.isTruncated, true);
  for (const race of ['cancel', 'root', 'revision']) {
    const waiting = deferred(); let cancelled = false;
    h.platform.findWorkspaceFiles = () => waiting.promise;
    const searching = h.store.search({ query: 'alpha', isCancelled: () => cancelled });
    if (race === 'cancel') cancelled = true;
    else if (race === 'root') h.store.replaceRoot(root('workspace-b'));
    else h.event(metadata(h.store.capture().id, 2));
    waiting.resolve({ ...result, workspaceId: race === 'root' ? root().id : h.store.capture().id });
    if (race === 'revision') await assert.rejects(searching, (error) => error.code === 'workspaceIndexChanged');
    else assert.equal(await searching, null);
  }
});

test('effect replay retains one listener, and disposal removes it even if subscription returns late', async () => {
  const h = indexedHarness(), holder = { current: null };
  const lease = getStableResource(holder, [h.platform], () => new WorkspaceStore({ platform: h.platform }));
  let release = lease.retain();
  h.picks.push(root()); await lease.resource.pick(); await settle();
  release(); release = lease.retain(); await settle();
  await lease.resource.readIndex();
  assert.deepEqual(h.counts(), { listening: 1, released: 0 });
  release(); await settle();
  assert.deepEqual(h.counts(), { listening: 1, released: 1 });
  const late = indexedHarness(), subscription = deferred(); let cleaned = false;
  late.platform.onWorkspaceIndexChange = () => subscription.promise;
  await late.pick(); late.store.dispose();
  subscription.resolve(() => { cleaned = true; }); await settle();
  assert.equal(cleaned, true);
});

test('successful listener retry clears its old warning', async () => {
  const h = indexedHarness(), failure = { code: 'workspaceWatch', detail: 'subscription failed' };
  let attempts = 0;
  h.platform.onWorkspaceIndexChange = async () => {
    if (++attempts === 1) throw failure;
    return () => {};
  };
  await h.pick(); await settle();
  assert.equal(h.store.getSnapshot().watchWarning, failure);
  await h.store.readIndex(); await settle();
  assert.equal(attempts, 2);
  assert.equal(h.store.getSnapshot().watchWarning, null);
});

test('late listener registration catches a scan completion which occurred before it subscribed', async () => {
  const h = indexedHarness(), subscription = deferred(); let scans = 0;
  h.platform.onWorkspaceIndexChange = () => subscription.promise;
  h.platform.readWorkspaceIndex = async (request) => metadata(request.workspaceId, 1,
    ++scans === 1 ? { isScanning: true, indexedCount: 0 } : { isScanning: false, indexedCount: 20 });
  await h.pick(); await settle();
  assert.equal(h.store.getSnapshot().index.isScanning, true);
  subscription.resolve(() => {}); await settle(); await settle();
  assert.equal(h.store.getSnapshot().index.isScanning, false);
  assert.equal(h.store.getSnapshot().index.indexedCount, 20);
  assert.equal(scans, 2);
});

test('late listener registration does not reread a completed index or revive a disposed store', async () => {
  for (const disposed of [false, true]) {
    const h = indexedHarness(), subscription = deferred(); let scans = 0;
    h.platform.onWorkspaceIndexChange = () => subscription.promise;
    h.platform.readWorkspaceIndex = async (request) => { scans++; return metadata(request.workspaceId); };
    await h.pick(); await settle();
    if (disposed) h.store.dispose();
    subscription.resolve(() => {}); await settle(); await settle();
    assert.equal(scans, 1);
  }
});
