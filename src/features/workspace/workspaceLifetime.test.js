import test from 'node:test';
import assert from 'node:assert/strict';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { WorkspaceStore } from './WorkspaceStore.js';
import { deferred, harness, node, page, root, settle } from './workspaceTestSupport.js';

test('effect replay retains the root, cached tree, expansion and an outstanding read; actual unmount invalidates and closes it', async () => {
  const h = harness(), holder = { current: null }, a = root(), waiting = deferred();
  const create = () => new WorkspaceStore({ platform: h.platform });
  const lease = getStableResource(holder, [h.platform], create), store = lease.resource;
  let release = lease.retain();
  h.trees.set(a.rootId, [node('folder', true)]); h.picks.push(a); await store.pick();
  h.trees.set('folder', (request) => waiting.promise.then(() => page(request, [node('file')])));
  const pending = store.toggleDirectory('folder'); await settle();
  const token = store.capture();
  release();
  const same = getStableResource(holder, [h.platform], () => assert.fail('must preserve the store'));
  assert.equal(same, lease); release = same.retain(); await settle();
  assert.equal(store.isCurrent(token), true);
  assert.equal(store.getSnapshot().expanded.has('folder'), true);
  waiting.resolve(); await pending;
  assert.equal(store.getNode('file').id, 'file');
  assert.equal(h.calls.length, 2);
  const late = deferred();
  h.trees.set('folder', (request) => late.promise.then(() => page(request, [node('late-file')])));
  const refresh = store.retry('folder'); await settle();
  release(); await settle();
  late.resolve(); await refresh;
  assert.equal(store.isCurrent(token), false);
  assert.equal(store.getNode('late-file'), null);
  assert.equal(store.listeners.size, 0);
  assert.deepEqual(h.closed, [a.id]);
});

test('unmount during the picker closes its late registration without publishing or loading the root', async () => {
  const h = harness(), waiting = deferred();
  let updates = 0; h.store.subscribe(() => updates++);
  h.picks.push(waiting.promise);
  const pending = h.store.pick(); await settle();
  h.store.dispose(); const before = updates;
  waiting.resolve(root()); await pending;
  assert.equal(updates, before);
  assert.equal(h.calls.length, 0);
  assert.deepEqual(h.closed, [root().id]);
});
