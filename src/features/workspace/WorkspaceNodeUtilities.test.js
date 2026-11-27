import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../documents/documentTestSupport.js';
import { attachBufferFormatting } from '../editor/bufferFormatting.js';
import { normalizedModel } from '../documents/undoableModelTestSupport.js';
import { WorkspaceComparisonController } from '../comparison/WorkspaceComparisonController.js';
import { captureWorkspaceComparison } from '../comparison/workspaceComparison.js';
import { deferred, node, page, root, settle } from './workspaceTestSupport.js';
import { utilityFixture, replaceUtilityNode, removeUtilityNode } from './workspaceNodeUtilitiesTestSupport.js';

for (const textKind of ['path', 'name']) {
  test(`copy ${textKind} uses native text and a plain clipboard write without reading or interpreting display paths`, async () => {
    const f = await utilityFixture();
    replaceUtilityNode(f, 'file', { name: 'display�.txt', path: '/display/�.txt' });
    f.state.text = textKind === 'path' ? 'C:\\Users\\姓名\\file %.txt' : 'actual file %.txt';
    const result = await f.controller.readText('file', textKind);
    assert.equal(result.kind, textKind === 'path' ? 'copiedPath' : 'copiedName');
    assert.equal(result.text, f.state.text); assert.equal(result.written, true); assert.equal(result.stale, false);
    assert.deepEqual(f.state.reads, [{ workspaceId: f.folder.id, nodeId: 'file', kind: textKind }]);
    assert.deepEqual(f.state.writes, [{ text: f.state.text, columnBlockLineCount: null }]);
    assert.notEqual(result.text, result.entry.path); assert.deepEqual(f.state.shows, []);
    assert.deepEqual(f.state.events, [result]);
  });
}

test('files and collapsed child directories may be copied and shown without opening or expanding them', async () => {
  const f = await utilityFixture();
  await f.workspace.toggleDirectory('branch');
  const expanded = new Set(f.workspace.expanded), directories = f.workspace.directories;
  await f.controller.readText('branch', 'name');
  const result = await f.controller.show('branch');
  assert.equal(result.mode, 'selectionRequested'); assert.equal(result.stale, false);
  assert.deepEqual(f.state.shows, [{ workspaceId: f.folder.id, nodeId: 'branch' }]);
  assert.deepEqual(f.workspace.expanded, expanded); assert.equal(f.workspace.directories, directories);
});

for (const mode of ['selectionRequested', 'parentOpened']) {
  test(`system display preserves the actual ${mode} result`, async () => {
    const f = await utilityFixture();
    f.platform.showWorkspaceNode = async request => { f.state.shows.push(request); return { ...f.response(request), mode }; };
    const result = await f.controller.show('file');
    assert.equal(result.kind, 'shown'); assert.equal(result.mode, mode); assert.equal(result.stale, false);
    assert.deepEqual(f.state.reads, []); assert.deepEqual(f.state.writes, []); assert.deepEqual(f.state.events, [result]);
  });
}

for (const change of ['workspace', 'node ID', 'entry ID', 'name', 'path', 'type', 'missing text', 'wrong text type']) {
  test(`copy rejects a malformed ${change} response before touching the clipboard`, async () => {
    const f = await utilityFixture();
    f.platform.readWorkspaceNodeText = async request => {
      const value = { ...f.response(request), text: 'native text' };
      if (change === 'workspace') value.workspaceId = 'different';
      if (change === 'node ID') value.nodeId = 'different';
      if (change === 'entry ID') value.entry.id = 'different';
      if (change === 'name') value.entry.name = 'renamed';
      if (change === 'path') value.entry.path = '/changed';
      if (change === 'type') value.entry.isDirectory = true;
      if (change === 'missing text') delete value.text;
      if (change === 'wrong text type') value.text = 123;
      return value;
    };
    await assert.rejects(f.controller.readText('file', 'path'), { code: 'workspaceChanged' });
    assert.deepEqual(f.state.writes, []); assert.deepEqual(f.state.events, []);
  });
}

test('unknown system display modes are refused instead of claiming the item was selected', async () => {
  const f = await utilityFixture();
  f.platform.showWorkspaceNode = async request => ({ ...f.response(request), mode: 'openedFile' });
  await assert.rejects(f.controller.show('file'), { code: 'workspaceChanged' });
  assert.deepEqual(f.state.events, []);
});

test('missing roots, unknown or root nodes, disposed controllers and invalid copy kinds never invoke system methods', async t => {
  for (const mode of ['no root', 'unknown node', 'root node', 'disposed', 'invalid kind', 'file collapse']) await t.test(mode, async () => {
    const f = await utilityFixture();
    if (mode === 'no root') await f.workspace.close();
    if (mode === 'disposed') f.controller.dispose();
    const id = mode === 'unknown node' ? 'missing' : mode === 'root node' ? f.folder.rootId : 'file';
    const attempt = mode === 'file collapse' ? f.controller.collapse(id) : f.controller.readText(id, mode === 'invalid kind' ? 'url' : 'path');
    await assert.rejects(attempt);
    assert.deepEqual(f.state.reads, []); assert.deepEqual(f.state.shows, []); assert.deepEqual(f.state.writes, []);
    assert.deepEqual(f.state.events, []);
  });
});

test('a target captured by an old menu is refused after rename, refresh or removal', async t => {
  for (const change of ['rename', 'refresh', 'remove']) await t.test(change, async () => {
    const f = await utilityFixture(), target = f.controller.begin('file');
    if (change === 'rename') replaceUtilityNode(f, 'file', { name: 'new name' });
    if (change === 'refresh') await f.workspace.refresh();
    if (change === 'remove') removeUtilityNode(f, 'file');
    assert.equal(await f.controller.readText('file', 'path', { target }), null);
    assert.deepEqual(f.state.reads, []); assert.deepEqual(f.state.writes, []); assert.deepEqual(f.state.events, []);
  });
});

for (const change of ['switch root', 'root round trip', 'close root', 'rename', 'same fields replacement', 'remove',
  'parent collapse', 'parent collapse round trip', 'refresh', 'cancel', 'dispose', 'cancel callback']) {
  test(`a late copy read after ${change} cannot write the clipboard or report success`, async () => {
    const f = await utilityFixture(), wait = deferred(); let cancelled = false;
    f.platform.readWorkspaceNodeText = async request => {
      f.state.reads.push(request); const value = { ...f.response(request), text: 'old native text' };
      await wait.promise; return value;
    };
    const copying = f.controller.readText('nested-file', 'path', { isCancelled: () => cancelled });
    if (change === 'switch root' || change === 'root round trip') {
      await f.pick(root('new-root')); if (change === 'root round trip') await f.pick(f.folder);
    }
    if (change === 'close root') await f.workspace.close();
    if (change === 'rename') replaceUtilityNode(f, 'nested-file', { name: 'new name' });
    if (change === 'same fields replacement') replaceUtilityNode(f, 'nested-file');
    if (change === 'remove') removeUtilityNode(f, 'nested-file');
    if (change === 'parent collapse' || change === 'parent collapse round trip') {
      await f.workspace.toggleDirectory('child'); if (change === 'parent collapse round trip') await f.workspace.toggleDirectory('child');
    }
    if (change === 'refresh') await f.workspace.refresh();
    if (change === 'cancel') f.controller.cancel();
    if (change === 'dispose') f.controller.dispose();
    if (change === 'cancel callback') cancelled = true;
    wait.resolve(); const result = await copying;
    assert.equal(result.stale, true); assert.equal(result.written, false);
    assert.deepEqual(f.state.writes, []); assert.deepEqual(f.state.events, []);
  });
}

test('only the newest utility request can report success or submit a clipboard write', async () => {
  const f = await utilityFixture(), wait = deferred(); let calls = 0;
  f.platform.readWorkspaceNodeText = async request => {
    f.state.reads.push(request); const value = { ...f.response(request), text: request.nodeId };
    if (++calls === 1) await wait.promise; return value;
  };
  const first = f.controller.readText('file', 'path');
  const newest = await f.controller.readText('leaf', 'name');
  wait.resolve(); const old = await first;
  assert.equal(old.stale, true); assert.equal(newest.stale, false);
  assert.deepEqual(f.state.writes, [{ text: 'leaf', columnBlockLineCount: null }]);
  assert.deepEqual(f.state.events, [newest]);
});

test('cancellation after clipboard submission suppresses old status without pretending to undo a completed write', async () => {
  const f = await utilityFixture(), wait = deferred(), started = deferred();
  f.platform.writeClipboardText = async request => { f.state.writes.push(request); started.resolve(); await wait.promise; };
  const copying = f.controller.readText('file', 'name');
  await started.promise; f.controller.cancel(); wait.resolve();
  const result = await copying;
  assert.equal(result.written, true); assert.equal(result.stale, true);
  assert.deepEqual(f.state.writes, [{ text: f.state.text, columnBlockLineCount: null }]);
  assert.deepEqual(f.state.events, []);
});

test('cancel and disposal remove their workspace subscriptions immediately while a native request is still waiting', async t => {
  for (const mode of ['cancel', 'dispose']) await t.test(mode, async () => {
    const f = await utilityFixture(), wait = deferred(), listeners = f.workspace.listeners.size;
    f.platform.readWorkspaceNodeText = async request => {
      const value = { ...f.response(request), text: 'old text' }; await wait.promise; return value;
    };
    const pending = f.controller.readText('file', 'path');
    assert.equal(f.workspace.listeners.size, listeners + 1);
    f.controller[mode]();
    assert.equal(f.workspace.listeners.size, listeners);
    wait.resolve(); const result = await pending;
    assert.equal(result.stale, true); assert.equal(f.workspace.listeners.size, listeners);
    assert.deepEqual(f.state.writes, []); assert.deepEqual(f.state.events, []);
  });
});

test('native or clipboard failures propagate unchanged while the target is current', async t => {
  for (const stage of ['read', 'show', 'write']) await t.test(stage, async () => {
    const f = await utilityFixture(), error = { code: 'permissionDenied', detail: stage };
    f.platform[stage === 'read' ? 'readWorkspaceNodeText' : stage === 'show' ? 'showWorkspaceNode' : 'writeClipboardText'] = async () => { throw error; };
    await assert.rejects(stage === 'show' ? f.controller.show('file') : f.controller.readText('file', 'path'), actual => actual === error);
    assert.deepEqual(f.state.events, []);
  });
});

test('late native and clipboard failures remain attached to stale results instead of the replacement workspace', async t => {
  for (const stage of ['read', 'show', 'write']) await t.test(stage, async () => {
    const f = await utilityFixture(), wait = deferred(), started = deferred(), error = { code: 'permissionDenied' };
    f.platform[stage === 'read' ? 'readWorkspaceNodeText' : stage === 'show' ? 'showWorkspaceNode' : 'writeClipboardText'] = async () => {
      started.resolve(); await wait.promise; throw error;
    };
    const pending = stage === 'show' ? f.controller.show('file') : f.controller.readText('file', 'path');
    await started.promise; await f.pick(root('new-root')); wait.resolve();
    const result = await pending;
    assert.equal(result.workspaceId, f.folder.id); assert.equal(result.stale, true); assert.deepEqual(result.errors, [error]);
    assert.deepEqual(f.state.events, []);
  });
});

test('collapse removes its own and cached descendant expansion by parent identity while retaining pages and sibling branches', async () => {
  const f = await utilityFixture();
  // A similarly prefixed display path must not make the sibling a descendant.
  replaceUtilityNode(f, 'branch-shadow', { path: '/generated/branch/deceptive-display-path' });
  const captured = f.workspace.directories, nodes = f.workspace.nodes, parents = f.workspace.parents;
  const result = await f.controller.collapse('branch');
  assert.equal(result.kind, 'collapsed'); assert.equal(result.stale, false);
  assert.deepEqual(new Set(result.collapsedDirectoryIds), new Set(['branch', 'child', 'deep']));
  assert.deepEqual(f.workspace.expanded, new Set([f.folder.rootId, 'sibling', 'branch-shadow']));
  assert.equal(f.workspace.directories, captured); assert.equal(f.workspace.nodes, nodes); assert.equal(f.workspace.parents, parents);
  for (const id of ['branch', 'child', 'deep']) assert.equal(f.workspace.directories[id], captured[id]);
  assert.deepEqual(f.state.reads, []); assert.deepEqual(f.state.shows, []); assert.deepEqual(f.state.writes, []);
});

test('collapse preserves a larger loaded page, requested count and remaining pagination', async () => {
  const f = await utilityFixture();
  f.trees.set('branch', [node('child', true), ...Array.from({ length: 604 }, (_, index) => node(`paged-${index}`))]);
  await f.workspace.loadDirectory('branch'); await f.workspace.loadMore('branch');
  const directory = f.workspace.directories.branch, entries = directory.entries;
  assert.equal(directory.requestedCount, 400); assert.equal(directory.entries.length, 400); assert.equal(directory.hasMore, true);
  await f.controller.collapse('branch');
  assert.equal(f.workspace.directories.branch, directory); assert.equal(f.workspace.directories.branch.entries, entries);
  assert.equal(f.workspace.directories.branch.total, 605); assert.equal(f.workspace.directories.branch.hasMore, true);
  await f.workspace.toggleDirectory('branch');
  assert.equal(f.workspace.directories.branch, directory); assert.equal(f.workspace.expanded.has('child'), false);
});

test('collapse also removes remembered descendants when the selected directory was already collapsed', async () => {
  const f = await utilityFixture();
  await f.workspace.toggleDirectory('branch');
  assert.equal(f.workspace.expanded.has('child'), true);
  await f.controller.collapse('branch');
  await f.workspace.toggleDirectory('branch');
  assert.equal(f.workspace.expanded.has('branch'), true);
  assert.equal(f.workspace.expanded.has('child'), false); assert.equal(f.workspace.expanded.has('deep'), false);
  assert.equal(f.workspace.directories.child.loaded, true); assert.equal(f.workspace.directories.deep.loaded, true);
});

test('pending directory reads may populate retained caches but never re-expand the collapsed directory or descendants', async () => {
  const f = await utilityFixture(), wait = deferred();
  f.trees.set('branch', request => wait.promise.then(() => page(request, [node('child', true), node('later-child', true)])));
  const loading = f.workspace.loadDirectory('branch', 400);
  await settle(); const request = f.workspace.requests.get('branch');
  await f.controller.collapse('branch');
  assert.equal(f.workspace.requests.get('branch'), request);
  wait.resolve(); await loading;
  assert.equal(f.workspace.directories.branch.requestedCount, 400);
  assert.equal(f.workspace.directories.branch.loaded, true); assert.equal(f.workspace.directories.branch.loading, false);
  assert.equal(f.workspace.getNode('later-child').isDirectory, true);
  for (const id of ['branch', 'child', 'deep', 'later-child']) assert.equal(f.workspace.expanded.has(id), false);
  assert.equal(f.workspace.expanded.has('sibling'), true);
});

test('pending first expansion resolves as collapsed after its directory read finishes', async () => {
  const f = await utilityFixture(), wait = deferred();
  replaceUtilityNode(f, 'file', { id: 'unloaded', name: 'unloaded', isDirectory: true });
  f.trees.set('unloaded', request => wait.promise.then(() => page(request, [node('new-file')])));
  const expanding = f.workspace.toggleDirectory('unloaded');
  await settle(); await f.controller.collapse('unloaded');
  wait.resolve(); assert.equal(await expanding, false);
  assert.equal(f.workspace.directories.unloaded.loaded, true); assert.equal(f.workspace.expanded.has('unloaded'), false);
});

test('utility operations preserve dirty pinned models, undo, saved versions, comparison baseline and captured disk strings', async () => {
  const f = await utilityFixture(), d = setup();
  d.session.createBuffer = file => attachBufferFormatting(normalizedModel(file.text), file);
  d.session.add({ id: 'dirty-doc', name: 'nested-file', path: '/generated/nested-file', text: 'disk text' });
  const entry = d.session.entries.get('dirty-doc'), model = entry.buffer;
  model.replaceUndoable('unsaved text', 'LF'); entry.metadata.pinned = true;
  const version = model.getAlternativeVersionId(), savedVersion = entry.savedVersion, activeId = d.session.activeId;
  const comparison = new WorkspaceComparisonController({ workspace: f.workspace });
  const baseline = comparison.mark('nested-file');
  const diskComparison = captureWorkspaceComparison({ workspaceId: f.folder.id, baselineNodeId: 'nested-file', nodeId: 'file',
    left: { name: 'nested-file', path: '/generated/nested-file', text: 'left disk' },
    right: { name: 'file', path: '/generated/file', text: 'right disk' } }, f.workspace.capture(), 'nested-file', 'file');
  const documentState = d.session.getSnapshot();
  await f.controller.readText('nested-file', 'path'); await f.controller.show('nested-file'); await f.controller.collapse('branch');
  assert.equal(d.session.getSnapshot(), documentState); assert.equal(d.session.activeId, activeId);
  assert.equal(d.session.getBuffer('dirty-doc'), model); assert.equal(model.getValue(), 'unsaved text');
  assert.equal(model.getAlternativeVersionId(), version); assert.equal(entry.savedVersion, savedVersion);
  assert.equal(entry.metadata.dirty, true); assert.equal(entry.metadata.pinned, true); assert.deepEqual(d.released, []);
  assert.equal(comparison.baseline, baseline); assert.equal(diskComparison.originalText, 'left disk'); assert.equal(diskComparison.modifiedText, 'right disk');
  assert.equal(model.undo(), true); assert.equal(model.getValue(), 'disk text');
  comparison.dispose();
});
