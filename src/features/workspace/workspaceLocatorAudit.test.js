import test from 'node:test';
import assert from 'node:assert/strict';
import { WorkspaceLocatorStore } from './WorkspaceLocatorStore.js';
import { deferred, harness, root, settle } from './workspaceTestSupport.js';

const metadata = (workspaceId) => ({ workspaceId, revision: 1, isScanning: false,
  indexedCount: 1, limit: 50_000, isTruncated: false, extensions: ['txt'], warnings: [] });

async function fixture() {
  const h = harness(), calls = [];
  h.platform.readWorkspaceIndex = async ({ workspaceId }) => metadata(workspaceId);
  h.platform.findWorkspaceFiles = async (request) => {
    calls.push(request);
    return { workspaceId: request.workspaceId, revision: 1,
      entries: [{ id: 'generated-file', name: 'generated.txt', path: '/generated/generated.txt' }],
      total: 1, offset: request.offset, hasMore: false };
  };
  await h.pick(); await settle();
  const locator = new WorkspaceLocatorStore(h.store);
  await locator.initialize(); await settle();
  return { ...h, locator, calls };
}

test('a retry completing after root replacement preserves the cancelled locator error', async (t) => {
  const f = await fixture(), waiting = deferred();
  t.after(() => { f.locator.dispose(); f.store.dispose(); });
  f.platform.readWorkspaceIndex = () => waiting.promise;
  const retrying = f.locator.retry(); await settle();
  f.store.replaceRoot(root('workspace-b'));
  assert.equal(f.locator.getSnapshot().error.code, 'workspaceChanged');
  waiting.resolve(metadata(root().id)); await retrying;
  assert.equal(f.locator.getSnapshot().loading, false);
  assert.equal(f.locator.getSnapshot().error?.code, 'workspaceChanged');
  assert.deepEqual(f.locator.getSnapshot().entries, []);
});

test('a queued query after root replacement cannot restart the cancelled locator', async (t) => {
  const f = await fixture();
  t.after(() => { f.locator.dispose(); f.store.dispose(); });
  const requests = f.calls.length;
  f.store.replaceRoot(root('workspace-b'));
  await f.locator.setQuery('queued-input');
  assert.equal(f.calls.length, requests);
  assert.equal(f.locator.getSnapshot().loading, false);
  assert.equal(f.locator.getSnapshot().error?.code, 'workspaceChanged');
  assert.deepEqual(f.locator.getSnapshot().entries, []);
});
