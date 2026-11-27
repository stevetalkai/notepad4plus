import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, root, deferred, page, node, settle } from './workspaceTestSupport.js';

test('rename patches all registered descendant IDs and keeps collapsed caches, loaded pages and expansion after refresh failure', async t => {
  const h = harness(); t.after(() => h.store.dispose());
  const folder = { ...node('folder', true), path: '/generated/workspace-a/old' };
  const children = Array.from({ length: 410 }, (_, index) => ({ ...node(`file-${index}`), path: `${folder.path}/${index}.txt` }));
  h.trees.set('workspace-a:root', [folder]); h.trees.set('folder', children);
  await h.pick(); await h.store.toggleDirectory('folder'); await h.store.loadMore('folder');
  await h.store.toggleDirectory('folder');
  const result = { entry: { ...folder, name: 'new', path: '/generated/workspace-a/new' },
    nodes: [{ ...folder, name: 'new', path: '/generated/workspace-a/new' },
      ...children.map(child => ({ ...child, path: child.path.replace('/old/', '/new/') }))] };
  assert.equal(h.store.applyRename(h.store.capture(), result), true);
  h.trees.set('workspace-a:root', { code: 'io' }); await assert.rejects(h.store.refresh(), { code: 'io' });
  assert.equal(h.store.getNode('folder').path, '/generated/workspace-a/new');
  assert.equal(h.store.getNode('file-399').path, '/generated/workspace-a/new/399.txt');
  assert.equal(h.store.directories.folder.requestedCount, 400); assert.equal(h.store.directories.folder.entries.length, 400);
  assert.equal(h.store.directories.folder.hasMore, true); assert.equal(h.store.expanded.has('folder'), false);
  await h.store.toggleDirectory('folder'); assert.equal(h.store.getNode('file-0').path, '/generated/workspace-a/new/0.txt');
});

test('an old directory request cannot restore old names after the rename response was applied', async t => {
  const h = harness(); t.after(() => h.store.dispose());
  const old = node('one'); h.trees.set('workspace-a:root', [old]); await h.pick();
  const gate = deferred(); h.trees.set('workspace-a:root', request => gate.promise.then(() => page(request, [old])));
  const pending = h.store.refresh(); await settle();
  const renamed = { ...old, name: 'two', path: '/generated/two' };
  h.store.applyRename(h.store.capture(), { entry: renamed, nodes: [renamed] });
  gate.resolve(); assert.equal(await pending, null);
  assert.equal(h.store.getNode('one').name, 'two'); assert.equal(h.store.refreshing, false);
});

test('old root rename results cannot patch a later root even when opaque IDs are repeated by a test platform', async t => {
  const h = harness(); t.after(() => h.store.dispose());
  h.trees.set('workspace-a:root', [node('same')]); await h.pick(); const previous = h.store.capture();
  h.trees.set('workspace-b:root', [node('same')]); await h.pick(root('workspace-b'));
  assert.equal(h.store.applyRename(previous, { entry: { ...node('same'), name: 'old-root-result' } }), false);
  assert.equal(h.store.getNode('same').name, 'same');
});
