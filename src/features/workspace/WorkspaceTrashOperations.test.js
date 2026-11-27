import test from 'node:test';
import assert from 'node:assert/strict';
import { trashHarness } from './workspaceTrashTestSupport.js';
import { deferred, root, settle, page } from './workspaceTestSupport.js';
import { SplitEditors } from '../split/SplitEditors.js';
import { createDocumentEntry, disposeDocumentEntry } from '../documents/documentEntry.js';

const ofType = (h, type) => h.calls.filter(call => call.type === type);

test('dirty related documents take priority over pinned ones and do not save, close or trash', async t => {
  const h = await trashHarness(t, { count: 2 });
  h.session.togglePin('doc-0'); h.session.getBuffer('doc-1').setValue('unsaved');
  await assert.rejects(h.controller.trash('folder'), { code: 'workspaceTrashDirty', detail: 'doc-1.txt' });
  assert.equal(ofType(h, 'release').length, 0); assert.equal(ofType(h, 'trash').length, 0); assert.equal(ofType(h, 'save').length, 0);
  assert.equal(h.session.entries.size, 2); assert.equal(h.tokens.size, 0);
});

test('clean pinned documents are refused without closing or asking to save', async t => {
  const h = await trashHarness(t); h.session.togglePin('doc-0');
  await assert.rejects(h.controller.trash('folder'), { code: 'workspaceTrashPinned', detail: 'doc-0.txt' });
  assert.equal(ofType(h, 'release').length, 0); assert.equal(ofType(h, 'trash').length, 0);
});

test('an already running automatic save cannot make an initially dirty trash request succeed', async t => {
  const h = await trashHarness(t), gate = deferred(); h.session.getBuffer('doc-0').setValue('automatic text');
  h.platform.autoSaveDocument = async request => { await gate.promise;
    const record = h.records.get(request.id); Object.assign(record, { version: 'auto-v2', savedText: request.text });
    return { document: { id: request.id, ...record }, warning: null }; };
  const saving = h.session.save('doc-0', { automatic: true }), trash = h.controller.trash('folder');
  await settle(); assert.equal(ofType(h, 'prepare').length, 0); gate.resolve(); await saving;
  assert.equal(h.session.entries.get('doc-0').metadata.dirty, false);
  await assert.rejects(trash, { code: 'workspaceTrashDirty', detail: 'doc-0.txt' });
  assert.equal(ofType(h, 'release').length, 0); assert.equal(ofType(h, 'trash').length, 0);
});

test('clean related files close before system trash; the last tab becomes an empty draft', async t => {
  const h = await trashHarness(t, { count: 2 });
  const result = await h.controller.trash('folder');
  assert.deepEqual(h.calls.filter(call => ['release', 'trash'].includes(call.type)).map(call => call.type), ['release', 'release', 'trash']);
  assert.deepEqual(result.closedDocumentIds, ['doc-0', 'doc-1']); assert.equal(result.trashed, true);
  assert.deepEqual(h.session.closed.map(item => item.id), ['doc-0', 'doc-1']);
  assert.equal(h.session.entries.size, 1); assert.equal(h.session.getBuffer(h.session.activeId).getValue(), '');
  assert.equal(h.session.entries.get(h.session.activeId).metadata.path, null); assert.equal(h.events.length, 1);
  assert.equal(h.store.getNode('folder'), null); assert.equal(h.tokens.size, 0);
});

test('a shared primary/secondary model is detached from both editors before it is disposed', async t => {
  const h = await trashHarness(t), split = new SplitEditors(h.session), model = h.session.getBuffer('doc-0');
  split.connect(); t.after(() => split.dispose());
  const editor = () => { let current = model; return { getModel: () => current, setModel: value => { current = value; },
    detachDocument(value) { if (current === value) current = null; }, focus() {} }; };
  const primary = editor(), secondary = editor();
  split.onReady('primary', primary); split.onReady('secondary', secondary); split.open('doc-0');
  const dispose = model.dispose; let count = 0;
  model.dispose = () => { assert.equal(primary.getModel(), null); assert.equal(secondary.getModel(), null); count += 1; dispose(); };
  await h.controller.trash('folder'); assert.equal(count, 1); assert.equal(split.secondaryId, null);
});

test('unrelated edits, saves and newly opened tabs do not cancel trash or enter its close list', async t => {
  const h = await trashHarness(t), gate = deferred(), prepare = h.platform.prepareWorkspaceTrash;
  const outside = h.add('outside', false);
  const savedOutside = h.session.save('outside');
  h.platform.prepareWorkspaceTrash = async request => { await gate.promise; return prepare(request); };
  const pending = h.controller.trash('folder'); await savedOutside; await settle(); outside.buffer.setValue('outside unsaved');
  h.add('new-unrelated', false); gate.resolve(); const result = await pending;
  assert.equal(result.trashed, true); assert.equal(h.session.getBuffer('outside'), outside.buffer);
  assert.equal(h.session.entries.get('outside').metadata.dirty, true); assert.ok(h.session.entries.has('new-unrelated'));
  assert.deepEqual(ofType(h, 'release').map(call => call.id), ['doc-0']);
  assert.deepEqual(ofType(h, 'save').map(call => call.id), ['outside']);
});

test('a related document opened while preparation waits is refused without closing the earlier documents', async t => {
  const h = await trashHarness(t), gate = deferred(), prepare = h.platform.prepareWorkspaceTrash;
  h.platform.prepareWorkspaceTrash = async request => { await gate.promise; return prepare(request); };
  const pending = h.controller.trash('folder'); await settle(); h.add('new-related'); gate.resolve();
  await assert.rejects(pending, { code: 'workspaceTrashOpenDocuments' });
  assert.equal(h.session.entries.size, 2); assert.equal(ofType(h, 'release').length, 0); assert.equal(ofType(h, 'trash').length, 0);
});

test('unknown or omitted plan IDs are not treated as permission to close or trash', async t => {
  for (const altered of ['unknown', 'omitted']) {
    const h = await trashHarness(t), prepare = h.platform.prepareWorkspaceTrash;
    h.platform.prepareWorkspaceTrash = async request => { const plan = await prepare(request);
      if (altered === 'unknown') { plan.affectedDocumentIds.push('not-in-ui'); plan.documents.push({ id: 'not-in-ui' }); }
      else plan.documents = []; return plan; };
    await assert.rejects(h.controller.trash('folder'), { code: 'workspaceTrashOpenDocuments' });
    assert.equal(ofType(h, 'release').length, 0); assert.equal(ofType(h, 'trash').length, 0);
  }
});

test('editing or pinning a related document while preparation waits refuses the operation', async t => {
  for (const changed of ['edit', 'pin']) {
    const h = await trashHarness(t), gate = deferred(), prepare = h.platform.prepareWorkspaceTrash;
    h.platform.prepareWorkspaceTrash = async request => { const result = await prepare(request); await gate.promise; return result; };
    const pending = h.controller.trash('folder'); await settle();
    if (changed === 'edit') h.session.getBuffer('doc-0').setValue('new unsaved body'); else h.session.togglePin('doc-0');
    gate.resolve(); await assert.rejects(pending, { code: changed === 'edit' ? 'workspaceTrashDirty' : 'workspaceTrashPinned', detail: 'doc-0.txt' });
    assert.equal(ofType(h, 'release').length, 0); assert.equal(h.session.entries.size, 1);
  }
});

test('changed version after an existing clean save refuses trash rather than silently closing a newer baseline', async t => {
  const h = await trashHarness(t), gate = deferred(), save = h.platform.saveDocument;
  h.platform.saveDocument = async request => { await gate.promise; return save(request); };
  const saving = h.session.save('doc-0'), trash = h.controller.trash('folder');
  await settle(); gate.resolve(); await saving; await assert.rejects(trash, { code: 'documentChanged' });
  assert.equal(ofType(h, 'release').length, 0); assert.equal(ofType(h, 'trash').length, 0);
});

test('release acknowledgement followed by editing restores the same native ID and allows saving the retained model', async t => {
  const h = await trashHarness(t), gate = deferred(), release = h.platform.releaseDocument, model = h.session.getBuffer('doc-0');
  h.platform.releaseDocument = async (...args) => { await release(...args); await gate.promise; };
  const pending = h.controller.trash('folder'); await settle(); assert.equal(h.records.has('doc-0'), false);
  model.setValue('typed before close acknowledgement'); const queuedSave = h.session.save('doc-0'); gate.resolve();
  await assert.rejects(pending, { code: 'workspaceTrashDirty', detail: 'doc-0.txt' });
  assert.equal(h.session.getBuffer('doc-0'), model); assert.equal(h.records.has('doc-0'), true);
  assert.equal(h.nativeClosed.length, 0); assert.equal(h.session.closed.length, 0);
  assert.deepEqual(ofType(h, 'cancel')[0].restoreDocumentIds, ['doc-0']); assert.equal(ofType(h, 'trash').length, 0);
  assert.equal(await queuedSave, true); assert.equal(h.records.get('doc-0').savedText, 'typed before close acknowledgement');
  assert.equal(ofType(h, 'save')[0].version, 'version-doc-0');
  assert.ok(h.calls.findIndex(call => call.type === 'cancel') < h.calls.findIndex(call => call.type === 'save'));
});

test('release acknowledgement after pinning or changing path/version keeps the model and its registered save handle', async t => {
  for (const changed of ['pin', 'version', 'path']) {
    const h = await trashHarness(t), gate = deferred(), release = h.platform.releaseDocument, model = h.session.getBuffer('doc-0');
    h.platform.releaseDocument = async (...args) => { await release(...args); await gate.promise; };
    const pending = h.controller.trash('folder'); await settle();
    if (changed === 'pin') h.session.togglePin('doc-0');
    else {
      const metadata = h.session.entries.get('doc-0').metadata; metadata.version = 'later';
      if (changed === 'path') metadata.path = '/generated/new-path.txt';
      h.records.set('doc-0', { ...h.tokens.values().next().value.get('doc-0'), version: 'later', path: metadata.path });
    }
    gate.resolve(); await assert.rejects(pending, { code: changed === 'pin' ? 'workspaceTrashPinned' : 'documentChanged' });
    assert.equal(h.session.getBuffer('doc-0'), model); assert.equal(ofType(h, 'trash').length, 0);
    assert.equal(await h.session.save('doc-0'), true);
    if (changed === 'path') assert.equal(h.records.get('doc-0').path, '/generated/new-path.txt');
  }
});

test('replacing a model while release waits retains the newer model and restores its original save baseline', async t => {
  const h = await trashHarness(t), gate = deferred(), release = h.platform.releaseDocument;
  const previous = h.session.entries.get('doc-0');
  h.platform.releaseDocument = async (...args) => { await release(...args); await gate.promise; };
  const pending = h.controller.trash('folder'); await settle();
  const replacement = createDocumentEntry(h.session, { ...previous.metadata, text: 'original\n' });
  h.session.entries.set('doc-0', replacement); h.session.publish(); disposeDocumentEntry(previous);
  gate.resolve(); await assert.rejects(pending, { code: 'documentChanged' });
  assert.equal(h.session.getBuffer('doc-0'), replacement.buffer);
  assert.equal(h.records.get('doc-0').version, 'version-doc-0'); assert.equal(h.records.get('doc-0').savedText, 'original\n');
  replacement.buffer.setValue('new model edits');
  assert.equal(await h.session.save('doc-0'), true); assert.equal(h.records.get('doc-0').savedText, 'new model edits');
  assert.equal(ofType(h, 'trash').length, 0);
});

test('a failed release acknowledgement also restores the retained registration and remains saveable', async t => {
  const h = await trashHarness(t), release = h.platform.releaseDocument, error = { code: 'state' };
  h.platform.releaseDocument = async (...args) => { await release(...args); throw error; };
  await assert.rejects(h.controller.trash('folder'), value => value === error);
  assert.ok(h.session.entries.has('doc-0')); assert.ok(h.records.has('doc-0'));
  h.session.getBuffer('doc-0').setValue('preserved after failed close');
  assert.equal(await h.session.save('doc-0'), true); assert.equal(ofType(h, 'trash').length, 0);
});

test('a failed first cancel retains restore IDs for the final retry and the same ID remains saveable with its original baseline', async t => {
  const h = await trashHarness(t), gate = deferred(), release = h.platform.releaseDocument, cancel = h.platform.cancelWorkspaceTrash;
  const model = h.session.getBuffer('doc-0'), attempts = [], error = { code: 'state', detail: 'generated cancel failure' };
  h.platform.releaseDocument = async (...args) => { await release(...args); await gate.promise; };
  h.platform.cancelWorkspaceTrash = async request => {
    attempts.push([...request.restoreDocumentIds]);
    if (attempts.length === 1) throw error;
    return cancel(request);
  };
  const pending = h.controller.trash('folder'); await settle(); model.setValue('retain through cancel retry'); gate.resolve();
  await assert.rejects(pending, value => value === error);
  assert.deepEqual(attempts, [['doc-0'], ['doc-0']]);
  assert.equal(h.session.getBuffer('doc-0'), model); assert.equal(h.records.get('doc-0').savedText, 'original\n');
  assert.equal(h.records.get('doc-0').version, 'version-doc-0'); assert.equal(h.tokens.size, 0);
  assert.equal(await h.session.save('doc-0'), true); assert.equal(h.records.get('doc-0').savedText, 'retain through cancel retry');
  assert.equal(ofType(h, 'trash').length, 0);
});

test('confirmed system trash does not become a failure when the unnecessary cancel transport would fail', async t => {
  const h = await trashHarness(t);
  let cancellations = 0;
  h.platform.cancelWorkspaceTrash = async () => { cancellations += 1; throw { code: 'state' }; };
  const result = await h.controller.trash('folder');
  assert.equal(result.trashed, true); assert.equal(result.confirmed, true);
  assert.equal(h.store.getNode('folder'), null); assert.equal(h.events.length, 1); assert.equal(h.tokens.size, 0);
  assert.equal(cancellations, 0); assert.deepEqual(result.errors, []);
});

test('an uncertain restored native path supports Save As using the retained ID and model', async t => {
  const h = await trashHarness(t), gate = deferred(), release = h.platform.releaseDocument, cancel = h.platform.cancelWorkspaceTrash;
  const model = h.session.getBuffer('doc-0');
  h.platform.releaseDocument = async (...args) => { await release(...args); await gate.promise; };
  h.platform.cancelWorkspaceTrash = async request => { await cancel(request);
    for (const id of request.restoreDocumentIds) h.records.get(id).path_uncertain = true; };
  const pending = h.controller.trash('folder'); await settle(); model.setValue('retained uncertain text'); gate.resolve();
  await assert.rejects(pending, { code: 'workspaceTrashDirty' });
  assert.equal(h.records.get('doc-0').savedText, 'original\n');
  await assert.rejects(h.session.save('doc-0'), { code: 'workspaceRenameIncomplete' });
  assert.equal(await h.session.save('doc-0', { saveAs: true }), true);
  assert.equal(h.session.getBuffer('doc-0'), model); assert.equal(h.records.get('doc-0').savedText, 'retained uncertain text');
  assert.equal(h.session.entries.get('doc-0').metadata.path, '/generated/safe-doc-0.txt');
});

test('failure to flush annotations prevents any release; later close failures do not reopen earlier closed tabs', async t => {
  const h = await trashHarness(t, { count: 2 }), error = { code: 'workspaceAnnotationsWrite' };
  let flushes = 0;
  await assert.rejects(h.controller.trash('folder', { flushBeforeRelease: async () => { flushes += 1; throw error; } }), value => value === error);
  assert.equal(ofType(h, 'release').length, 0);
  flushes = 0;
  await assert.rejects(h.controller.trash('folder', { flushBeforeRelease: async () => { if (++flushes === 2) throw error; } }), value => value === error);
  assert.equal(h.session.entries.has('doc-0'), false); assert.equal(h.session.entries.has('doc-1'), true);
  assert.deepEqual(h.session.closed.map(item => item.id), ['doc-0']); assert.equal(ofType(h, 'trash').length, 0);
});

test('system trash failure leaves already closed tabs closed and the last blank draft available', async t => {
  const h = await trashHarness(t), error = { code: 'io', detail: 'generated system trash failure' };
  h.platform.trashWorkspaceNode = async () => { throw error; };
  await assert.rejects(h.controller.trash('folder'), value => value === error);
  assert.equal(h.session.entries.has('doc-0'), false); assert.equal(h.session.closed.at(-1).id, 'doc-0');
  assert.equal(h.session.getBuffer(h.session.activeId).getValue(), ''); assert.equal(h.store.getNode('folder').name, 'folder');
  assert.equal(h.events.length, 0); assert.equal(h.tokens.size, 0);
});

test('native final registration checks refuse a newly opened related file without closing that new tab', async t => {
  const h = await trashHarness(t), gate = deferred(), release = h.platform.releaseDocument;
  h.platform.releaseDocument = async (...args) => { await release(...args); await gate.promise; };
  const pending = h.controller.trash('folder'); await settle(); const newer = h.add('new-related'); gate.resolve();
  await assert.rejects(pending, { code: 'workspaceTrashOpenDocuments' });
  assert.equal(h.session.getBuffer('new-related'), newer.buffer); assert.ok(h.records.has('new-related'));
  assert.equal(h.session.entries.has('doc-0'), false); assert.deepEqual(ofType(h, 'release').map(call => call.id), ['doc-0']);
});

test('a root change while a release waits restores the retained record and does not affect the new root', async t => {
  const h = await trashHarness(t), gate = deferred(), release = h.platform.releaseDocument, model = h.session.getBuffer('doc-0');
  h.platform.releaseDocument = async (...args) => { await release(...args); await gate.promise; };
  const pending = h.controller.trash('folder'); await settle(); await h.pick(root('workspace-b')); const count = h.treeCalls.length;
  gate.resolve(); const result = await pending;
  assert.equal(result.stale, true); assert.equal(h.session.getBuffer('doc-0'), model); assert.ok(h.records.has('doc-0'));
  assert.equal(ofType(h, 'trash').length, 0); assert.equal(h.treeCalls.length, count); assert.equal(h.events.length, 0);
  assert.equal(await h.session.save('doc-0', { saveAs: true }), true);
});

test('refreshing or folding the selected node while preparation waits cancels and releases its token', async t => {
  for (const changed of ['refresh', 'fold', 'dispose']) {
    const h = await trashHarness(t, { nested: changed === 'fold' }), gate = deferred(), prepare = h.platform.prepareWorkspaceTrash;
    h.platform.prepareWorkspaceTrash = async request => { const result = await prepare(request); await gate.promise; return result; };
    const pending = h.controller.trash('folder'); await settle();
    if (changed === 'refresh') await h.store.refresh();
    else if (changed === 'fold') await h.store.toggleDirectory('parent'); else h.controller.dispose();
    gate.resolve(); const result = await pending;
    assert.equal(result.stale, true); assert.equal(ofType(h, 'release').length, 0); assert.equal(h.tokens.size, 0);
  }
});

test('unconfirmed or unsuccessful native results always have a warning and never publish success or remove the cached node', async t => {
  for (const trashed of [true, false]) {
    const h = await trashHarness(t);
    h.platform.trashWorkspaceNode = async request => ({ ...request, entry: h.entry, trashed, confirmed: false, warning: null });
    const result = await h.controller.trash('folder');
    assert.equal(result.warning.code, 'workspaceTrashIncomplete'); assert.equal(result.errors.length, 1);
    assert.equal(h.events.length, 0); assert.equal(h.store.getNode('folder').name, 'folder');
  }
});

test('confirmed trash remains successful when refresh fails, and old directory results cannot resurrect the node', async t => {
  const h = await trashHarness(t), trash = h.platform.trashWorkspaceNode;
  h.platform.trashWorkspaceNode = async request => { const result = await trash(request); h.trees.set('workspace-a:root', { code: 'io' }); return result; };
  const result = await h.controller.trash('folder');
  assert.equal(result.trashed, true); assert.equal(result.refreshErrors.length, 1); assert.equal(h.events.length, 1);
  assert.equal(h.store.getNode('folder'), null); assert.equal(h.store.directories.folder, undefined);
});

test('a directory result already in flight at system completion cannot restore a successfully trashed node', async t => {
  const h = await trashHarness(t), gate = deferred(), list = h.platform.listWorkspaceDirectory, trash = h.platform.trashWorkspaceNode;
  let reads = 0, oldRefresh;
  h.platform.listWorkspaceDirectory = request => request.directoryId === 'workspace-a:root' && ++reads === 1
    ? gate.promise.then(() => page(request, [h.entry])) : list(request);
  h.platform.trashWorkspaceNode = async request => {
    oldRefresh = h.store.refresh(); await settle(); return trash(request);
  };
  assert.equal((await h.controller.trash('folder')).trashed, true); gate.resolve();
  assert.equal(await oldRefresh, null); assert.equal(h.store.getNode('folder'), null);
});

test('a save requested during trash waits and cannot recreate a document that has already closed', async t => {
  const h = await trashHarness(t), gate = deferred(), prepare = h.platform.prepareWorkspaceTrash;
  h.platform.prepareWorkspaceTrash = async request => { await gate.promise; return prepare(request); };
  const pending = h.controller.trash('folder'); await settle(); const saved = h.session.save('doc-0');
  assert.deepEqual(await h.session.save('doc-0', { automatic: true }), { saved: false, warning: null });
  gate.resolve(); await pending; assert.equal(await saved, false); assert.equal(ofType(h, 'save').length, 0);
});

test('closing twelve related files retains only the last ten recently closed documents', async t => {
  const h = await trashHarness(t, { count: 12 }); await h.controller.trash('folder');
  assert.deepEqual(h.session.closed.map(item => item.id), Array.from({ length: 10 }, (_, index) => `doc-${index + 2}`));
});

test('an unrelated registered ID with the same display path is not closed', async t => {
  const h = await trashHarness(t), other = h.add('different-native-id', false, { path: h.session.entries.get('doc-0').metadata.path });
  await h.controller.trash('folder'); assert.equal(h.session.getBuffer('different-native-id'), other.buffer);
  assert.deepEqual(ofType(h, 'release').map(call => call.id), ['doc-0']);
});
