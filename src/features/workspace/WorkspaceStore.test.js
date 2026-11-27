import test from 'node:test';
import assert from 'node:assert/strict';
import { deferred, harness, node, page, root, settle } from './workspaceTestSupport.js';

test('cancelled and failed selection preserve the prior root, expanded cache and registered files', async () => {
  const h = harness(), a = root();
  h.trees.set(a.rootId, [node('folder', true), node('file')]);
  h.trees.set('folder', [node('nested-file')]);
  await h.pick(a); await h.store.toggleDirectory('folder');
  const previous = h.store.getSnapshot();
  assert.equal(await h.pick(null), null);
  assert.equal(h.store.getSnapshot().root, previous.root);
  assert.equal(h.store.getSnapshot().directories, previous.directories);
  assert.deepEqual(h.store.getSnapshot().expanded, previous.expanded);
  const denied = { code: 'workspaceRead', detail: 'generated permission failure' };
  await assert.rejects(h.pick(denied), (error) => error === denied);
  assert.equal(h.store.getSnapshot().root, previous.root);
  assert.equal(h.store.getSnapshot().rootError, denied);
  assert.equal(h.store.getNode('nested-file').path, '/generated/nested-file');
  assert.deepEqual(h.closed, []);
});

test('a successfully selected root remains visible when its first list fails, with a local retry instead of a selection failure', async () => {
  const h = harness(), a = root(), b = root('workspace-b');
  await h.pick(a); const oldRoot = h.store.capture();
  const denied = { code: 'workspaceRead' };
  h.trees.set(b.rootId, denied);
  const selected = await h.pick(b);
  assert.equal(selected, h.store.capture());
  assert.equal(selected.id, b.id);
  assert.equal(h.store.isCurrent(oldRoot), false);
  assert.equal(h.store.getSnapshot().rootError, null);
  assert.equal(h.store.getSnapshot().picking, false);
  assert.equal(h.store.getSnapshot().directories[b.rootId].error, denied);
  h.trees.set(b.rootId, [node('readable')]); await h.store.retry(b.rootId);
  assert.equal(h.store.getNode('readable').id, 'readable');
  assert.equal(h.store.getSnapshot().directories[b.rootId].error, null);
});

test('empty, 201-item and 401-item folders expose 200-item prefixes without reading child folders', async (t) => {
  for (const count of [0, 201, 401]) await t.test(`${count} direct children`, async () => {
    const h = harness(), a = root();
    const entries = Array.from({ length: count }, (_, index) => node(`child-${index}`, index === 0));
    h.trees.set(a.rootId, entries);
    await h.pick(a);
    assert.equal(h.store.getSnapshot().directories[a.rootId].entries.length, Math.min(count, 200));
    const sizes = [200];
    while (h.store.getSnapshot().directories[a.rootId].hasMore) {
      await h.store.loadMore(a.rootId);
      sizes.push(sizes.at(-1) + 200);
    }
    const directory = h.store.getSnapshot().directories[a.rootId];
    assert.equal(directory.visibleCount, count);
    assert.equal(directory.total, count);
    assert.deepEqual(h.calls.map((request) => request.visibleCount), sizes);
    assert.ok(h.calls.every((request) => request.directoryId === a.rootId));
    await h.store.loadMore(a.rootId);
    assert.equal(h.calls.length, sizes.length);
  });
});

test('child directories load on first expansion; collapse and re-expansion retain nested state without rescanning', async () => {
  const h = harness(), a = root();
  h.trees.set(a.rootId, [node('folder', true)]);
  h.trees.set('folder', [node('nested', true)]);
  h.trees.set('nested', [node('file')]);
  await h.pick(a);
  assert.equal(h.calls.length, 1);
  await h.store.toggleDirectory('folder'); await h.store.toggleDirectory('nested');
  const cached = h.store.getSnapshot().directories.folder;
  assert.equal(await h.store.toggleDirectory('folder'), false);
  assert.equal(h.store.getSnapshot().directories.folder, cached);
  assert.equal(h.store.getSnapshot().expanded.has('nested'), true);
  assert.equal(await h.store.toggleDirectory('folder'), true);
  assert.equal(h.calls.length, 3);
  assert.equal(h.store.getNode('file').name, 'file');
  await assert.rejects(h.store.toggleDirectory('file'), (error) => error.code === 'workspaceNodeUnavailable');
  await assert.rejects(h.store.retry('unregistered'), (error) => error.code === 'workspaceNodeUnavailable');
  assert.equal(h.calls.length, 3);
});

test('failed load-more retains displayed entries and retries the same requested page', async () => {
  const h = harness(), a = root();
  const entries = Array.from({ length: 401 }, (_, index) => node(`file-${index}`));
  h.trees.set(a.rootId, entries); await h.pick(a);
  const before = h.store.getSnapshot().directories[a.rootId].entries;
  const denied = { code: 'workspaceRead' };
  h.trees.set(a.rootId, denied);
  await assert.rejects(h.store.loadMore(a.rootId), (error) => error === denied);
  let directory = h.store.getSnapshot().directories[a.rootId];
  assert.equal(directory.entries, before);
  assert.equal(directory.loading, false);
  assert.equal(directory.error, denied);
  h.trees.set(a.rootId, entries); await h.store.retry(a.rootId);
  directory = h.store.getSnapshot().directories[a.rootId];
  assert.equal(directory.entries.length, 400);
  assert.equal(directory.error, null);
  assert.deepEqual(h.calls.map((request) => request.visibleCount), [200, 400, 400]);
});

test('same-directory retry and more requests share one outstanding directory read', async () => {
  const h = harness(), a = root(), waiting = deferred();
  h.trees.set(a.rootId, [node('folder', true)]); await h.pick(a);
  h.trees.set('folder', (request) => waiting.promise.then(() => page(request, [node('file')])));
  const first = h.store.retry('folder');
  assert.equal(h.store.retry('folder'), first);
  assert.equal(h.store.loadMore('folder'), first);
  await settle(); assert.equal(h.calls.filter((request) => request.directoryId === 'folder').length, 1);
  waiting.resolve(); await first;
  assert.equal(h.store.getSnapshot().directories.folder.loading, false);
});

test('refresh loads parents first, preserves legal expansion and page size, and removes disappeared descendants', async () => {
  const h = harness(), a = root();
  h.trees.set(a.rootId, [node('kept', true), node('removed', true), node('collapsed', true)]);
  h.trees.set('kept', [node('nested', true)]);
  h.trees.set('nested', Array.from({ length: 201 }, (_, index) => node(`file-${index}`)));
  h.trees.set('removed', [node('orphan', true)]);
  h.trees.set('orphan', [node('gone')]);
  h.trees.set('collapsed', [node('cached')]);
  await h.pick(a);
  for (const id of ['kept', 'nested', 'removed', 'orphan', 'collapsed']) await h.store.toggleDirectory(id);
  await h.store.loadMore('nested'); await h.store.toggleDirectory('collapsed');
  const token = h.store.capture(), start = h.calls.length;
  h.trees.set(a.rootId, [node('kept', true), node('collapsed', true)]);
  h.trees.set('kept', [node('nested', true), node('new-file')]);
  await h.store.refresh();
  assert.equal(h.store.isCurrent(token), true);
  assert.deepEqual(h.calls.slice(start).map((request) => [request.directoryId, request.visibleCount]),
    [[a.rootId, 200], ['kept', 200], ['collapsed', 200], ['nested', 400]]);
  const snapshot = h.store.getSnapshot();
  assert.equal(snapshot.expanded.has('kept'), true);
  assert.equal(snapshot.expanded.has('nested'), true);
  assert.equal(snapshot.expanded.has('removed'), false);
  assert.equal(snapshot.expanded.has('orphan'), false);
  assert.equal(snapshot.directories.removed, undefined);
  assert.equal(snapshot.directories.orphan, undefined);
  assert.equal(h.store.getNode('gone'), null);
  assert.equal(snapshot.directories.collapsed.entries[0].id, 'cached');
  assert.equal(snapshot.refreshing, false);
});

test('refresh validates a collapsed ancestor when its descendant retains expanded state', async () => {
  const h = harness(), a = root();
  h.trees.set(a.rootId, [node('folder', true)]);
  h.trees.set('folder', [node('nested', true)]);
  h.trees.set('nested', [node('file')]);
  await h.pick(a); await h.store.toggleDirectory('folder'); await h.store.toggleDirectory('nested');
  await h.store.toggleDirectory('folder');
  h.trees.set('folder', []);
  const start = h.calls.length; await h.store.refresh();
  assert.deepEqual(h.calls.slice(start).map((request) => request.directoryId), [a.rootId, 'folder']);
  assert.equal(h.store.getSnapshot().expanded.has('nested'), false);
  assert.equal(h.store.getSnapshot().directories.nested, undefined);
});

test('refresh updates previously loaded collapsed directories but never scans their unopened children', async () => {
  const h = harness(), a = root();
  h.trees.set(a.rootId, [node('folder', true)]);
  h.trees.set('folder', [node('never-opened', true), ...Array.from({ length: 401 }, (_, index) => node(`old-${index}`))]);
  await h.pick(a); await h.store.toggleDirectory('folder'); await h.store.loadMore('folder');
  await h.store.toggleDirectory('folder');
  h.trees.set('folder', [node('never-opened', true), ...Array.from({ length: 401 }, (_, index) => node(`new-${index}`))]);
  const before = h.calls.length;
  await h.store.refresh();
  assert.equal(h.store.getSnapshot().expanded.has('folder'), false);
  await h.store.toggleDirectory('folder');
  assert.equal(h.store.getNode('old-0'), null);
  assert.equal(h.store.getNode('new-0').id, 'new-0');
  assert.equal(h.store.getSnapshot().directories.folder.entries.length, 400);
  assert.equal(h.store.getSnapshot().directories.folder.requestedCount, 400);
  assert.deepEqual(h.calls.slice(before).map(({ directoryId }) => directoryId), [a.rootId, 'folder']);
  assert.equal(h.calls.some(({ directoryId }) => directoryId === 'never-opened'), false);
});

test('one failing expanded branch keeps its cache and retry while independent branches still refresh', async () => {
  const h = harness(), a = root();
  h.trees.set(a.rootId, [node('bad', true), node('good', true)]);
  h.trees.set('bad', [node('old-file')]); h.trees.set('good', [node('other-file')]);
  await h.pick(a); await h.store.toggleDirectory('bad'); await h.store.toggleDirectory('good');
  const denied = { code: 'workspaceRead' };
  h.trees.set('bad', denied); h.trees.set('good', [node('new-file')]);
  await assert.rejects(h.store.refresh(), (error) => error === denied);
  assert.equal(h.store.getNode('old-file').id, 'old-file');
  assert.equal(h.store.getNode('new-file').id, 'new-file');
  assert.equal(h.store.getSnapshot().directories.bad.error, denied);
  assert.equal(h.store.getSnapshot().rootError, null);
  assert.equal(h.store.getSnapshot().refreshing, false);
  h.trees.set('bad', []); await h.store.retry('bad');
  assert.equal(h.store.getNode('old-file'), null);
  assert.equal(h.store.getSnapshot().directories.bad.error, null);
});

test('refresh invalidates an older directory read even if it resolves after the new page', async () => {
  const h = harness(), a = root(), waiting = deferred();
  h.trees.set(a.rootId, [node('folder', true)]); await h.pick(a);
  h.trees.set('folder', (request) => waiting.promise.then(() => page(request, [node('stale')])));
  const old = h.store.toggleDirectory('folder'); await settle();
  h.trees.set('folder', [node('current')]);
  await h.store.refresh();
  waiting.resolve(); await old;
  assert.equal(h.store.getNode('stale'), null);
  assert.equal(h.store.getNode('current').id, 'current');
});

test('duplicate refresh requests share one read and its late root result is ignored after closing', async () => {
  const h = harness(), a = root(), waiting = deferred();
  await h.pick(a);
  h.trees.set(a.rootId, (request) => waiting.promise.then(() => page(request, [node('late-root-file')])));
  const start = h.calls.length, first = h.store.refresh();
  assert.equal(h.store.refresh(), first);
  await settle(); assert.equal(h.calls.length, start + 1);
  await h.store.close(); waiting.resolve();
  assert.equal(await first, null);
  assert.equal(h.store.getSnapshot().root, null);
  assert.equal(h.store.getSnapshot().refreshing, false);
  assert.equal(h.store.getNode('late-root-file'), null);
});

test('a disappearing directory cannot be reintroduced by its outstanding successful or failing request', async (t) => {
  for (const fails of [false, true]) await t.test(fails ? 'late failure' : 'late success', async () => {
    const h = harness(), a = root(), waiting = deferred();
    h.trees.set(a.rootId, [node('removed', true)]); await h.pick(a);
    h.trees.set('removed', (request) => waiting.promise.then(() => page(request, [node('ghost')])));
    const old = h.store.toggleDirectory('removed'); await settle();
    h.trees.set(a.rootId, []); await h.store.refresh();
    if (fails) waiting.reject({ code: 'workspaceRead' }); else waiting.resolve();
    await old;
    assert.equal(h.store.getNode('ghost'), null);
    assert.equal(h.store.getSnapshot().directories.removed, undefined);
    assert.equal(h.store.getSnapshot().rootError, null);
  });
});

test('changing root and selecting the same root again reject old tree results and old file-open tokens', async () => {
  const h = harness(), a = root(), b = root('workspace-b'), waiting = deferred();
  h.trees.set(a.rootId, [node('folder', true)]); await h.pick(a);
  const oldRoot = h.store.capture();
  h.trees.set('folder', (request) => waiting.promise.then(() => page(request, [node('old-result')])));
  const old = h.store.toggleDirectory('folder'); await settle();
  await h.pick(b); await h.pick(a);
  assert.equal(h.store.isCurrent(oldRoot), false);
  assert.equal(h.store.isCurrent(h.store.capture()), true);
  assert.equal(h.store.capture().id, oldRoot.id);
  waiting.resolve(); await old;
  assert.equal(h.store.getNode('old-result'), null);
  assert.equal(h.store.getSnapshot().directories.folder, undefined);
});

test('failed close retains root and cache; successful close discards late results and closes only the matching root', async () => {
  const h = harness(), a = root(), waiting = deferred();
  h.trees.set(a.rootId, [node('folder', true)]); await h.pick(a);
  const token = h.store.capture(), denied = { code: 'workspaceClose' };
  h.platform.closeWorkspace = async () => { throw denied; };
  await assert.rejects(h.store.close(), (error) => error === denied);
  assert.equal(h.store.capture(), token);
  assert.equal(h.store.isCurrent(token), true);
  assert.equal(h.store.getSnapshot().closing, false);
  h.trees.set('folder', (request) => waiting.promise.then(() => page(request, [node('late-file')])));
  const old = h.store.toggleDirectory('folder'); await settle();
  h.platform.closeWorkspace = async (id) => { h.closed.push(id); };
  await h.store.close(); waiting.resolve(); await old;
  assert.equal(h.store.isCurrent(token), false);
  assert.equal(h.store.getSnapshot().root, null);
  assert.deepEqual(h.store.getSnapshot().directories, {});
  assert.equal(h.store.getSnapshot().expanded.size, 0);
  assert.deepEqual(h.closed, [a.id]);
});

test('duplicate picks merge and closing an uncompleted picker cleans up its late native registration', async () => {
  const h = harness(), waiting = deferred(), a = root();
  h.picks.push(waiting.promise);
  const first = h.store.pick(); assert.equal(h.store.pick(), first);
  assert.equal(h.store.getSnapshot().picking, true);
  await settle();
  await h.store.close(); waiting.resolve(a);
  assert.equal(await first, null);
  assert.equal(h.store.capture(), null);
  assert.deepEqual(h.closed, [a.id]);
  assert.equal(h.platform.active, null);
  assert.equal(h.calls.length, 0);
});

test('selecting a new root during close waits for the matching close and never starts a read against a closing session', async () => {
  const h = harness(), a = root(), b = root('workspace-b'), waiting = deferred();
  await h.pick(a); const token = h.store.capture();
  h.platform.closeWorkspace = async (id) => { h.closed.push(id); await waiting.promise; };
  const close = h.store.close();
  assert.equal(h.store.isCurrent(token), false);
  h.picks.push(b); const pick = h.store.pick(); await settle();
  assert.equal(h.store.capture(), token);
  assert.equal(h.calls.length, 1);
  waiting.resolve(); await close; await pick;
  assert.equal(h.store.capture().id, b.id);
  assert.deepEqual(h.closed, [a.id]);
  assert.equal(h.store.getSnapshot().closing, false);
  assert.equal(h.store.getSnapshot().directories[b.rootId].loaded, true);
});

test('synchronous platform failures settle busy flags and permit the next attempt', async () => {
  const h = harness(), denied = { code: 'workspaceRead' };
  h.platform.pickWorkspace = () => { throw denied; };
  await assert.rejects(h.store.pick(), (error) => error === denied);
  assert.equal(h.store.getSnapshot().picking, false);
  assert.equal(h.store.getSnapshot().rootError, denied);
  h.platform.pickWorkspace = () => root();
  await h.store.pick();
  h.platform.listWorkspaceDirectory = () => { throw denied; };
  await assert.rejects(h.store.refresh(), (error) => error === denied);
  assert.equal(h.store.getSnapshot().refreshing, false);
  assert.equal(h.store.getSnapshot().directories[root().rootId].loading, false);
  h.platform.listWorkspaceDirectory = async (request) => page(request, []);
  await h.store.retry(root().rootId);
  assert.equal(h.store.getSnapshot().directories[root().rootId].error, null);
});
