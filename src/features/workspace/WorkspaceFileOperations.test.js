import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../documents/documentTestSupport.js';
import { attachBufferFormatting } from '../editor/bufferFormatting.js';
import { normalizedModel } from '../documents/undoableModelTestSupport.js';
import { MAX_TABS } from '../documents/DocumentSession.js';
import { harness, node, root, deferred } from './workspaceTestSupport.js';
import { WorkspaceFileOperations } from './WorkspaceFileOperations.js';

async function fixture() {
  const h = harness(), folder = root();
  h.trees.set(folder.rootId, [node('source'), node('subdir', true)]);
  h.trees.set('subdir', []);
  await h.pick(folder);
  const d = setup();
  d.session.createBuffer = file => attachBufferFormatting(normalizedModel(file.text), file);
  const state = { mutations: [], opens: [], files: new Map(), events: [], next: 0 };
  const mutate = (request, kind) => {
    const parentId = kind === 'created' ? request.directoryId : folder.rootId;
    const number = ++state.next;
    const entry = { id: `new-node-${number}`, name: kind === 'created' ? `Untitled ${number}` : `source copy ${number}`,
      path: `/generated/${kind}-${number}`, isDirectory: false };
    const file = { id: `native-doc-${number}`, name: entry.name, path: entry.path, text: '',
      encoding: 'utf-8', bom: false, version: `disk-version-${number}` };
    state.files.set(entry.id, file);
    h.trees.set(parentId, [...(h.trees.get(parentId) ?? []), entry]);
    state.mutations.push({ kind, request, entry });
    return { workspaceId: request.workspaceId, parentId, entry };
  };
  h.platform.createWorkspaceFile = async request => mutate(request, 'created');
  h.platform.duplicateWorkspaceFile = async request => mutate(request, 'duplicated');
  d.platform.openWorkspaceFile = async request => { state.opens.push(request); return state.files.get(request.nodeId); };
  const controller = new WorkspaceFileOperations({ workspace: h.store, session: d.session,
    onEvent: result => state.events.push(result) });
  return { ...h, ...d, workspace: h.store, folder, state, controller, mutate };
}

test('creation opens the exact new node beyond the visible page and preserves existing expansion and page sizes', async () => {
  const f = await fixture();
  f.trees.set(f.folder.rootId, [node('subdir', true), ...Array.from({ length: 405 }, (_, i) => node(`old-${i}`))]);
  await f.workspace.refresh(); await f.workspace.loadMore(f.folder.rootId); await f.workspace.toggleDirectory('subdir');
  const expanded = new Set(f.workspace.expanded), previousCount = f.workspace.directories[f.folder.rootId].requestedCount;
  const original = f.session.getBuffer(f.id);
  const result = await f.controller.create();
  assert.equal(result.kind, 'created'); assert.equal(result.opened, true); assert.equal(result.stale, false);
  assert.deepEqual(result.errors, []); assert.deepEqual(result.refreshErrors, []);
  assert.deepEqual(f.state.mutations[0].request, { workspaceId: f.folder.id, directoryId: f.folder.rootId });
  assert.deepEqual(f.state.opens, [{ workspaceId: f.folder.id, nodeId: result.entry.id }]);
  assert.equal(f.workspace.getNode(result.entry.id), null);
  assert.equal(f.session.activeId, result.documentId);
  const entry = f.session.entries.get(result.documentId);
  assert.equal(entry.buffer.getValue(), ''); assert.equal(entry.metadata.dirty, false);
  assert.equal(entry.metadata.encoding, 'utf-8'); assert.equal(entry.metadata.version, 'disk-version-1');
  assert.equal(f.session.getBuffer(f.id), original);
  assert.deepEqual(f.workspace.expanded, expanded);
  assert.equal(f.workspace.directories[f.folder.rootId].requestedCount, previousCount);
  assert.equal(f.state.events[0], result);
});

test('creation in a collapsed directory neither expands nor reveals it, and a read-only open document does not block disk creation', async () => {
  const f = await fixture();
  f.session.entries.get(f.id).metadata.readOnly = true;
  f.session.entries.get(f.id).metadata.readOnlyInEditor = true;
  const result = await f.controller.create('subdir');
  assert.equal(result.opened, true);
  assert.equal(f.state.mutations[0].request.directoryId, 'subdir');
  assert.equal(f.workspace.expanded.has('subdir'), false);
  assert.equal(f.workspace.getSnapshot().revealRequest, null);
  assert.equal(f.workspace.getNode(result.entry.id), null);
});

test('duplication uses only the opaque source ID and does not open, save, or change a dirty pinned model', async () => {
  const f = await fixture();
  f.session.add({ id: 'source-doc', name: 'source', path: '/generated/source', text: 'saved text' });
  const entry = f.session.entries.get('source-doc'), model = entry.buffer;
  model.replaceUndoable('unsaved edit', 'LF'); entry.metadata.pinned = true; entry.metadata.readOnly = true;
  const savedVersion = entry.savedVersion, version = model.getAlternativeVersionId();
  const result = await f.controller.duplicate('source');
  assert.equal(result.kind, 'duplicated'); assert.equal(result.opened, false); assert.equal(result.documentId, null);
  assert.deepEqual(f.state.mutations[0].request, { workspaceId: f.folder.id, nodeId: 'source' });
  assert.deepEqual(f.state.opens, []); assert.deepEqual(f.released, []);
  assert.equal(f.session.getBuffer('source-doc'), model); assert.equal(model.getValue(), 'unsaved edit');
  assert.equal(model.getAlternativeVersionId(), version); assert.equal(entry.savedVersion, savedVersion);
  assert.equal(entry.metadata.dirty, true); assert.equal(entry.metadata.pinned, true);
  assert.equal(model.undo(), true); assert.equal(model.getValue(), 'saved text');
});

test('a disk-created file persists when document opening fails; the error is reported separately from creation', async () => {
  const f = await fixture(), error = { code: 'tooLarge' };
  f.platform.openWorkspaceFile = async () => { throw error; };
  const result = await f.controller.create();
  assert.equal(result.kind, 'created'); assert.equal(result.opened, false);
  assert.deepEqual(result.errors, [error]); assert.deepEqual(result.refreshErrors, []);
  assert.equal(f.state.files.has(result.entry.id), true);
  assert.equal(f.workspace.getNode(result.entry.id).id, result.entry.id);
  assert.equal(f.session.activeId, f.id); assert.deepEqual(f.released, []);
  assert.equal(f.state.events[0], result);
});

test('tree and index refresh errors do not turn completed creation or duplication into disk-operation failures', async (t) => {
  for (const kind of ['created', 'duplicated']) await t.test(kind, async () => {
    const f = await fixture(), treeError = { code: 'workspaceRead' }, indexError = { code: 'workspaceIndexRead' };
    f.workspace.refresh = () => { throw treeError; };
    f.workspace.refreshIndex = async () => { throw indexError; };
    const result = kind === 'created' ? await f.controller.create() : await f.controller.duplicate('source');
    assert.equal(result.kind, kind); assert.equal(result.opened, kind === 'created');
    assert.deepEqual(result.errors, []); assert.deepEqual(result.refreshErrors, [treeError, indexError]);
    assert.equal(f.state.files.has(result.entry.id), true); assert.equal(f.state.events[0], result);
  });
});

test('native permission failures propagate unchanged without files, opens, refreshes, or success events', async (t) => {
  for (const kind of ['created', 'duplicated']) await t.test(kind, async () => {
    const f = await fixture(), error = { code: 'readOnly', detail: 'generated directory permission' };
    let refreshes = 0; f.workspace.refresh = () => { refreshes++; return Promise.resolve(); };
    f.workspace.platform[kind === 'created' ? 'createWorkspaceFile' : 'duplicateWorkspaceFile'] = async () => { throw error; };
    await assert.rejects(kind === 'created' ? f.controller.create() : f.controller.duplicate('source'), actual => actual === error);
    assert.equal(f.state.files.size, 0); assert.deepEqual(f.state.opens, []); assert.deepEqual(f.state.events, []);
    assert.equal(refreshes, 0); assert.equal(f.session.activeId, f.id);
  });
});

for (const change of ['new document', 'switch away and back', 'edit primary', 'edit other document', 'save begins', 'replace model']) {
  test(`a creation completed after ${change} refreshes the file but does not open or take focus`, async () => {
    const f = await fixture(), wait = deferred();
    f.session.add({ id: 'other', name: 'other', text: 'other text' }); f.session.activate(f.id);
    f.workspace.platform.createWorkspaceFile = async request => { const result = f.mutate(request, 'created'); await wait.promise; return result; };
    const creating = f.controller.create();
    if (change === 'new document') f.session.newDocument();
    if (change === 'switch away and back') { f.session.activate('other'); f.session.activate(f.id); }
    if (change === 'edit primary') f.session.getBuffer(f.id).setValue('new current edit');
    if (change === 'edit other document') f.session.getBuffer('other').replaceUndoable('secondary edit', 'LF');
    if (change === 'save begins') { f.session.entries.get(f.id).metadata.saving = true; f.session.publish(); }
    if (change === 'replace model') { f.session.remove(f.id); f.session.add({ id: f.id, name: 'replacement', text: 'replacement body' }); }
    const active = f.session.activeId, models = new Map([...f.session.entries].map(([id, entry]) => [id, entry.buffer]));
    wait.resolve(); const result = await creating;
    assert.equal(result.stale, true); assert.equal(result.opened, false); assert.equal(f.session.activeId, active);
    assert.deepEqual(f.state.opens, []); assert.deepEqual(f.state.events, []);
    assert.equal(f.workspace.getNode(result.entry.id).id, result.entry.id);
    for (const [id, model] of models) assert.equal(f.session.getBuffer(id), model);
  });
}

for (const change of ['switch root', 'root round trip', 'close root', 'dispose', 'cancel callback']) {
  test(`late creation after ${change} cannot refresh the new root or open a document`, async () => {
    const f = await fixture(), wait = deferred(); let cancelled = false;
    f.workspace.platform.createWorkspaceFile = async request => { const result = f.mutate(request, 'created'); await wait.promise; return result; };
    const creating = f.controller.create(undefined, { isCancelled: () => cancelled });
    if (change === 'switch root' || change === 'root round trip') { await f.pick(root('new-root')); if (change === 'root round trip') await f.pick(f.folder); }
    if (change === 'close root') await f.workspace.close();
    if (change === 'dispose') f.controller.dispose();
    if (change === 'cancel callback') cancelled = true;
    let refreshes = 0; const refresh = f.workspace.refresh;
    f.workspace.refresh = () => { refreshes++; return refresh(); };
    wait.resolve(); const result = await creating;
    assert.equal(result.stale, true); assert.equal(result.opened, false);
    assert.equal(f.session.activeId, f.id); assert.deepEqual(f.state.opens, []); assert.deepEqual(f.state.events, []);
    assert.equal(refreshes, ['dispose', 'cancel callback'].includes(change) ? 1 : 0);
  });
}

test('same-root newer requests keep both disk files but only the newest opens and reports success', async () => {
  const f = await fixture(), wait = deferred(); let number = 0;
  f.workspace.platform.createWorkspaceFile = async request => { const result = f.mutate(request, 'created'); if (++number === 1) await wait.promise; return result; };
  const first = f.controller.create(); const second = await f.controller.create();
  wait.resolve(); const old = await first;
  assert.equal(old.stale, true); assert.equal(second.stale, false);
  assert.equal(f.state.files.size, 2); assert.equal(f.state.opens.length, 1);
  assert.equal(f.session.activeId, second.documentId); assert.deepEqual(f.state.events, [second]);
});

test('obsolete native failures retain the original error in a stale result rather than reporting against a new root', async () => {
  const f = await fixture(), wait = deferred(), error = { code: 'permissionDenied' };
  f.workspace.platform.createWorkspaceFile = async () => { await wait.promise; throw error; };
  const creating = f.controller.create(); await f.pick(root('new-root'));
  wait.resolve(); const result = await creating;
  assert.equal(result.stale, true); assert.equal(result.workspaceId, f.folder.id); assert.deepEqual(result.errors, [error]);
  assert.deepEqual(f.state.events, []); assert.deepEqual(f.state.opens, []);
});

test('late new native handles are released exactly once when another document action cancels opening', async () => {
  const f = await fixture(), wait = deferred(), started = deferred();
  f.platform.openWorkspaceFile = async request => { f.state.opens.push(request); started.resolve(); await wait.promise; return f.state.files.get(request.nodeId); };
  const creating = f.controller.create(); await started.promise;
  const newId = f.session.newDocument(); const current = f.session.getBuffer(newId);
  wait.resolve(); const result = await creating;
  assert.equal(result.stale, true); assert.equal(result.opened, false);
  assert.deepEqual(f.released, ['native-doc-1']); assert.equal(f.session.activeId, newId);
  assert.equal(f.session.getBuffer(newId), current); assert.equal(f.state.files.size, 1);
});

test('late open rejection after a newer document action remains stale and cannot publish creation success', async () => {
  const f = await fixture(), wait = deferred(), started = deferred(), error = { code: 'readFailed' };
  f.platform.openWorkspaceFile = async () => { started.resolve(); await wait.promise; throw error; };
  const creating = f.controller.create(); await started.promise;
  const currentId = f.session.newDocument(); wait.resolve(); const result = await creating;
  assert.equal(result.stale, true); assert.equal(result.opened, false); assert.deepEqual(result.errors, [error]);
  assert.equal(f.session.activeId, currentId); assert.deepEqual(f.state.events, []); assert.deepEqual(f.released, []);
  assert.equal(f.state.files.has(result.entry.id), true);
});

test('malformed late mutation results cannot become file failures against a replacement root', async () => {
  const f = await fixture(), wait = deferred();
  f.workspace.platform.createWorkspaceFile = async () => { await wait.promise; return { workspaceId: f.folder.id, entry: null }; };
  const creating = f.controller.create(); await f.pick(root('new-root')); wait.resolve();
  const result = await creating;
  assert.equal(result.stale, true); assert.equal(result.workspaceId, f.folder.id);
  assert.deepEqual(result.errors, [{ code: 'workspaceChanged' }]);
  assert.deepEqual(f.state.opens, []); assert.deepEqual(f.state.events, []);
});

test('a document action during the final tree refresh prevents creation from taking focus after its model was accepted', async () => {
  const f = await fixture(), wait = deferred(), installed = deferred();
  f.workspace.refresh = async () => { await wait.promise; };
  f.session.refreshRecent = async () => { installed.resolve(); };
  const creating = f.controller.create(); await installed.promise; await new Promise(resolve => setImmediate(resolve));
  const model = f.session.getBuffer('native-doc-1'), currentId = f.session.newDocument();
  wait.resolve(); const result = await creating;
  assert.equal(result.opened, true); assert.equal(result.stale, true); assert.equal(f.session.activeId, currentId);
  assert.equal(f.session.getBuffer('native-doc-1'), model); assert.deepEqual(f.state.events, []); assert.deepEqual(f.released, []);
});

test('late handles already claimed by another action are never released or overwritten', async () => {
  const f = await fixture(), wait = deferred(), started = deferred();
  f.platform.openWorkspaceFile = async request => { started.resolve(); await wait.promise; return f.state.files.get(request.nodeId); };
  const creating = f.controller.create(); await started.promise;
  f.session.add(f.state.files.get('new-node-1')); const model = f.session.getBuffer('native-doc-1');
  model.replaceUndoable('concurrent dirty text', 'LF');
  wait.resolve(); const result = await creating;
  assert.equal(result.stale, true); assert.equal(f.session.getBuffer('native-doc-1'), model);
  assert.equal(model.getValue(), 'concurrent dirty text'); assert.deepEqual(f.released, []);
});

test('same displayed path never merges the created node or native document ID with an existing dirty document', async () => {
  const f = await fixture();
  f.session.add({ id: 'different-native-id', name: 'same-name', path: '/generated/same-display-path', text: 'existing disk' });
  const existing = f.session.getBuffer('different-native-id'); existing.replaceUndoable('existing dirty', 'LF');
  f.workspace.platform.createWorkspaceFile = async request => {
    const result = f.mutate(request, 'created'); result.entry.path = '/generated/same-display-path'; result.entry.name = 'same-name';
    Object.assign(f.state.files.get(result.entry.id), { path: result.entry.path, name: result.entry.name }); return result;
  };
  const result = await f.controller.create();
  assert.equal(result.opened, true); assert.equal(result.documentId, 'native-doc-1');
  assert.equal(f.session.getBuffer('different-native-id'), existing); assert.equal(existing.getValue(), 'existing dirty');
  assert.equal(f.session.getBuffer(result.documentId).getValue(), ''); assert.deepEqual(f.released, []);
});

test('a recent-records failure after acceptance reports the installed document truthfully', async () => {
  const f = await fixture(), error = { code: 'recentRead' };
  f.session.refreshRecent = async () => { throw error; };
  const result = await f.controller.create();
  assert.equal(result.opened, true); assert.equal(result.documentId, 'native-doc-1');
  assert.deepEqual(result.errors, [error]); assert.equal(f.session.activeId, result.documentId);
  assert.equal(f.state.files.size, 1); assert.deepEqual(f.released, []);
});

test('changes during recent loading leave the installed model owned but prevent later focus or success status', async () => {
  const f = await fixture(), wait = deferred(), started = deferred();
  f.session.refreshRecent = async () => { started.resolve(); await wait.promise; };
  const creating = f.controller.create(); await started.promise;
  const accepted = f.session.getBuffer('native-doc-1'); accepted.replaceUndoable('typed during recent refresh', 'LF');
  const currentId = f.session.newDocument(); wait.resolve(); const result = await creating;
  assert.equal(result.opened, true); assert.equal(result.stale, true);
  assert.equal(f.session.getBuffer('native-doc-1'), accepted); assert.equal(accepted.getValue(), 'typed during recent refresh');
  assert.equal(f.session.activeId, currentId); assert.deepEqual(f.state.events, []); assert.deepEqual(f.released, []);
});

test('a synchronous install publication selecting another tab keeps the new model without taking focus or publishing success', async () => {
  const f = await fixture(); let switched = false;
  const unsubscribe = f.session.subscribe(() => {
    if (!switched && f.session.entries.has('native-doc-1')) {
      switched = true;
      f.session.activate(f.id);
    }
  });
  const result = await f.controller.create(); unsubscribe();
  assert.equal(switched, true); assert.equal(result.opened, true); assert.equal(result.stale, true);
  assert.equal(f.session.activeId, f.id); assert.equal(f.session.getBuffer('native-doc-1').getValue(), '');
  assert.deepEqual(f.state.events, []); assert.deepEqual(f.released, []);
});

test('normal tab-limit and model-construction rejection preserve the created disk file and release its handle once', async (t) => {
  for (const mode of ['limit', 'model failure']) await t.test(mode, async () => {
    const f = await fixture();
    if (mode === 'limit') {
      while (f.session.entries.size < MAX_TABS) f.session.newDocument();
      for (const { metadata } of f.session.entries.values()) metadata.pinned = true;
    }
    else f.session.createBuffer = () => { throw new Error('generated model failure'); };
    const active = f.session.activeId; const result = await f.controller.create();
    assert.equal(result.opened, false); assert.equal(result.errors.length, 1);
    assert.equal(mode === 'limit' ? result.errors[0].code : result.errors[0].message, mode === 'limit' ? 'tabLimit' : 'generated model failure');
    assert.equal(f.state.files.size, 1); assert.equal(f.session.activeId, active); assert.deepEqual(f.released, ['native-doc-1']);
  });
});

test('invalid roots, wrong node types, and restoration are refused before any native mutation', async (t) => {
  for (const mode of ['no root', 'file for create', 'directory for duplicate', 'unknown node', 'restoring', 'disposed']) await t.test(mode, async () => {
    const f = await fixture();
    if (mode === 'no root') await f.workspace.close();
    if (mode === 'restoring') f.session.restoring = true;
    if (mode === 'disposed') f.controller.dispose();
    const attempt = mode === 'directory for duplicate' ? f.controller.duplicate('subdir')
      : f.controller.create(mode === 'file for create' ? 'source' : mode === 'unknown node' ? 'missing' : undefined);
    await assert.rejects(attempt);
    assert.deepEqual(f.state.mutations, []); assert.deepEqual(f.state.opens, []); assert.deepEqual(f.state.events, []);
  });
});
