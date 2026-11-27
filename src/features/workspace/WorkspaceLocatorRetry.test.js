import test from 'node:test';
import assert from 'node:assert/strict';
import { WorkspaceLocatorStore } from './WorkspaceLocatorStore.js';

test('retrying an asynchronous rebuild with unchanged members searches again on completion', async () => {
  const root = { id: 'same-root' }, listeners = new Set();
  let index = { revision: 1, isScanning: false, loading: false }, failed = false, queries = 0;
  const emit = patch => { index = { ...index, ...patch }; for (const listener of listeners) listener(); };
  const workspace = {
    capture: () => root, isCurrent: value => value === root,
    subscribe: callback => { listeners.add(callback); return () => listeners.delete(callback); },
    getSnapshot: () => ({ index }), readIndex: async () => index,
    refreshIndex: async () => { emit({ isScanning: true }); return index; },
    search: async () => { queries++; if (failed) throw { code: 'workspaceIndexRead' };
      return { revision: 1, entries: [{ id: 'unchanged-file' }], total: 1, hasMore: false }; },
  };
  const store = new WorkspaceLocatorStore(workspace);
  await store.initialize(); await new Promise(resolve => setTimeout(resolve, 0));
  failed = true; await store.search(); assert.equal(store.getSnapshot().error.code, 'workspaceIndexRead');
  failed = false; await store.retry(); assert.equal(index.isScanning, true);
  emit({ isScanning: false }); await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(queries, 3); assert.equal(store.getSnapshot().error, null);
  assert.equal(store.getSnapshot().entries[0].id, 'unchanged-file'); store.dispose();
});
