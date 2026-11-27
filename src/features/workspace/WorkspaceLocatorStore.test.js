import test from 'node:test';
import assert from 'node:assert/strict';
import { WorkspaceLocatorStore } from './WorkspaceLocatorStore.js';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
function setup() {
  const listeners = new Set(), calls = [];
  const root = { id: 'A' };
  let active = root, revision = 1;
  let index = { revision, isScanning: false, loading: false, error: null };
  const workspace = {
    capture: () => root, isCurrent: value => value === active,
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    getSnapshot: () => ({ index }), readIndex: async () => index, refreshIndex: async () => index,
    search: async request => { calls.push(request); return { revision, entries: [{ id: `file-${request.offset}` }], total: 2, hasMore: request.offset === 0 }; },
  };
  const emit = patch => { index = { ...index, ...patch }; revision = index.revision; for (const listener of listeners) listener(); };
  const store = new WorkspaceLocatorStore(workspace);
  return { store, workspace, calls, emit, listeners, switchRoot: () => { active = { id: 'B' }; emit({ revision: 0 }); } };
}

test('result paging carries the whole-index revision and does not search the loaded tree', async () => {
  const { store, calls } = setup(); await store.initialize(); await tick();
  assert.equal(store.getSnapshot().entries[0].id, 'file-0');
  await store.loadMore();
  assert.deepEqual(store.getSnapshot().entries.map(file => file.id), ['file-0', 'file-1']);
  assert.equal(calls[1].offset, 1); assert.equal(calls[1].revision, 1);
  assert.equal(store.getSnapshot().hasMore, false); store.dispose();
});
test('a late search result cannot replace a newer query', async () => {
  const { store, workspace } = setup();
  let old;
  workspace.search = request => request.query === 'old' ? new Promise(resolve => { old = resolve; })
    : Promise.resolve({ revision: 1, entries: [{ id: request.query }], total: 1, hasMore: false });
  const pending = store.setQuery('old'); await store.setQuery('new');
  old({ revision: 1, entries: [{ id: 'old' }], total: 1, hasMore: false }); await pending;
  assert.equal(store.getSnapshot().query, 'new'); assert.equal(store.getSnapshot().entries[0].id, 'new'); store.dispose();
});
test('root changes clear the results and pending native queries are cancelled', async () => {
  const { store, workspace, switchRoot, listeners } = setup();
  let resolve, request;
  workspace.search = input => { request = input; return new Promise(done => { resolve = done; }); };
  const pending = store.search('target'); switchRoot();
  assert.equal(request.isCancelled(), true);
  resolve({ revision: 1, entries: [{ id: 'old-root' }], total: 1, hasMore: false }); await pending;
  assert.equal(store.getSnapshot().error.code, 'workspaceChanged'); assert.deepEqual(store.getSnapshot().entries, []);
  store.dispose(); assert.equal(listeners.size, 0);
});
test('scan completion runs a query even when the revision of an empty index remains zero', async () => {
  const { store, emit, calls } = setup();
  emit({ revision: 0, isScanning: true }); await store.initialize(); assert.equal(calls.length, 0);
  emit({ isScanning: false }); await tick(); assert.equal(calls.length, 1);
  emit({ isScanning: false }); await tick(); assert.equal(calls.length, 1); store.dispose();
});
test('changing the index refreshes the current query and replaces stale pages', async () => {
  const { store, emit, calls } = setup(); await store.initialize(); await tick();
  await store.setQuery('nested'); await store.loadMore(); assert.equal(store.getSnapshot().entries.length, 2);
  emit({ revision: 2 }); await tick();
  assert.equal(calls.at(-1).query, 'nested'); assert.equal(calls.at(-1).offset, 0);
  assert.equal(store.getSnapshot().entries.length, 1); assert.equal(store.getSnapshot().revision, 2); store.dispose();
});
test('a stale page retries from the beginning only once and exposes persistent failures', async () => {
  const { store, workspace } = setup(); await store.search();
  const calls = [];
  workspace.search = async request => { calls.push(request); throw { code: 'workspaceIndexChanged' }; };
  await store.loadMore(); assert.equal(calls.length, 2);
  assert.equal(calls[0].offset, 1); assert.equal(calls[1].offset, 0);
  assert.equal(store.getSnapshot().error.code, 'workspaceIndexChanged'); assert.equal(store.getSnapshot().loading, false); store.dispose();
});
test('failed reads retain the error and a successful retry restores matching files', async () => {
  const { store, workspace } = setup();
  workspace.readIndex = async () => { throw { code: 'workspaceIndexRead' }; };
  await store.initialize();
  // A healthy previously published index can still be queried after the read failure.
  await tick(); assert.equal(store.getSnapshot().entries.length, 1);
  workspace.search = async () => { throw { code: 'workspaceIndexRead' }; };
  await store.search(); assert.equal(store.getSnapshot().error.code, 'workspaceIndexRead');
  workspace.search = async () => ({ revision: 2, entries: [{ id: 'recovered' }], total: 1, hasMore: false });
  await store.retry(); assert.equal(store.getSnapshot().entries[0].id, 'recovered'); assert.equal(store.getSnapshot().error, null); store.dispose();
});
