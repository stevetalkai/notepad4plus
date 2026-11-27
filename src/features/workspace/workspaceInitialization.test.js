import test from 'node:test';
import assert from 'node:assert/strict';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { WorkspaceStore } from './WorkspaceStore.js';
import { deferred, harness, root, settle } from './workspaceTestSupport.js';

function restoringHarness() {
  const h = harness(), waiting = deferred(), released = [], calls = [];
  h.platform.restoreWorkspace = () => { calls.push('restore'); return waiting.promise; };
  h.platform.cancelWorkspaceRestore = () => { calls.push('cancel'); };
  h.platform.releaseWorkspace = async (id) => { released.push(id); };
  h.platform.listWorkspaceRecords = async () => { calls.push('records'); return { recent: [], favorites: [], warning: null }; };
  h.platform.openSavedWorkspace = async () => { calls.push('openSaved'); return root('manually-opened'); };
  return { ...h, waiting, released, events: calls };
}

test('startup restoration is accepted once and exposes the restored root for sidebar opening despite a local list failure', async () => {
  const h = restoringHarness(), a = root('restored'), denied = { code: 'workspaceDirectoryRead' };
  const warning = { code: 'workspaceRecordsWrite', detail: 'generated startup warning' };
  h.trees.set(a.rootId, denied);
  const first = h.store.initialize(); assert.equal(h.store.initialize(), first);
  assert.equal(h.store.getSnapshot().restoring, true);
  await settle(); h.waiting.resolve({ root: a, warning });
  const selected = await first; await h.store.loadRecords();
  assert.equal(selected, h.store.capture());
  assert.equal(h.store.getSnapshot().restored, true);
  assert.equal(h.store.getSnapshot().restoredRootId, a.id);
  assert.equal(h.store.getSnapshot().restoreWarning, warning);
  assert.equal(h.store.getSnapshot().directories[a.rootId].error, denied);
  assert.equal(h.store.getSnapshot().rootError, null);
  assert.equal(h.store.getSnapshot().restoring, false);
  assert.equal(h.store.getSnapshot().initialized, true);
  assert.equal(h.events.filter((event) => event === 'restore').length, 1);
  assert.ok(h.events.includes('records'));
  assert.equal(h.events.includes('cancel'), false);
});

test('manual pick, cancellation, failure, saved open and empty close outrank an outstanding restoration', async (t) => {
  for (const action of ['pick', 'cancel-pick', 'failed-pick', 'saved-open', 'empty-close']) await t.test(action, async () => {
    const h = restoringHarness(), restored = root('late-restored');
    const startup = h.store.initialize(); await settle();
    if (action === 'pick') await h.pick(root('manual'));
    if (action === 'cancel-pick') await h.pick(null);
    if (action === 'failed-pick') await assert.rejects(h.pick({ code: 'workspacePermissionDenied' }));
    if (action === 'saved-open') await h.store.openSaved('saved-record');
    if (action === 'empty-close') await h.store.close();
    const current = h.store.capture();
    h.waiting.resolve({ root: restored, warning: { code: 'obsolete-warning' } }); await startup;
    assert.equal(h.store.capture(), current);
    assert.equal(h.store.getSnapshot().restored, false);
    assert.equal(h.store.getSnapshot().restoring, false);
    assert.equal(h.store.getSnapshot().restoreWarning, null);
    assert.deepEqual(h.released, [restored.id]);
    assert.ok(h.events.includes('cancel'));
    assert.equal(h.closed.includes(current?.id), false);
    if (action === 'empty-close') assert.deepEqual(h.closed, [null]);
  });
});

test('a manual operation before initialization skips restore while still loading native records', async () => {
  const h = restoringHarness();
  await h.pick(root('manual'));
  await h.store.initialize(); await h.store.loadRecords();
  assert.equal(h.events.includes('restore'), false);
  assert.ok(h.events.includes('records'));
  assert.equal(h.events[0], 'cancel');
  assert.equal(h.store.capture().id, 'manual');
});

test('late restore failure does not replace the warning or root from a later manual selection', async () => {
  const h = restoringHarness(), startup = h.store.initialize(); await settle();
  await h.pick(root('manual'));
  h.waiting.reject({ code: 'workspacePermissionDenied' }); await startup;
  assert.equal(h.store.capture().id, 'manual');
  assert.equal(h.store.getSnapshot().restoreWarning, null);
  assert.equal(h.store.getSnapshot().rootError, null);
});

test('a late restore result with the current root identity is never released', async () => {
  const h = restoringHarness(), startup = h.store.initialize(); await settle();
  await h.pick(root('manual'));
  const current = h.store.capture();
  h.waiting.resolve({ root: { ...current }, warning: null }); await startup;
  assert.equal(h.store.capture(), current);
  assert.deepEqual(h.released, []);
});

test('an obsolete saved-open waiting for cancel completion never starts native open after a later manual pick', async () => {
  const h = restoringHarness(), cancelled = deferred();
  let cancellations = 0;
  h.platform.cancelWorkspaceRestore = () => ++cancellations === 1 ? cancelled.promise : undefined;
  const old = h.store.openSaved('obsolete');
  await h.pick(root('manual'));
  cancelled.resolve(); assert.equal(await old, null);
  assert.equal(h.events.includes('openSaved'), false);
  assert.equal(h.store.capture().id, 'manual');
  assert.equal(h.store.getSnapshot().openingSaved, false);
});

test('a saved open queued behind close is skipped when a newer saved open supersedes it', async () => {
  const h = restoringHarness(), closing = deferred(), opened = [];
  await h.pick();
  h.platform.closeWorkspace = () => closing.promise;
  h.platform.openSavedWorkspace = (id) => { opened.push(id); return root(id); };
  const close = h.store.close(), obsolete = h.store.openSaved('obsolete'), latest = h.store.openSaved('latest');
  closing.resolve(); await close;
  assert.equal(await obsolete, null); await latest;
  assert.deepEqual(opened, ['latest']);
  assert.equal(h.store.capture().id, 'latest');
});

test('initialization remains one native restore when a snapshot subscriber requests initialization again', async () => {
  const h = restoringHarness();
  h.store.subscribe(() => h.store.initialize());
  const startup = h.store.initialize(); await settle();
  h.waiting.resolve({ root: null, warning: null }); await startup;
  assert.equal(h.events.filter((event) => event === 'restore').length, 1);
  assert.equal(h.store.getSnapshot().initialized, true);
});

test('startup read and restore failures remain independent warnings and do not reject initialization', async () => {
  const h = restoringHarness(), readError = { code: 'workspaceRecordsRead' }, restoreError = { code: 'workspacePermissionDenied' };
  h.platform.listWorkspaceRecords = () => { throw readError; };
  const startup = h.store.initialize(); await settle(); h.waiting.reject(restoreError);
  assert.equal(await startup, null);
  assert.equal(h.store.getSnapshot().recordsWarning, readError);
  assert.equal(h.store.getSnapshot().restoreWarning, restoreError);
  assert.equal(h.store.getSnapshot().restoring, false);
  assert.equal(h.store.getSnapshot().recordsLoading, false);
  assert.equal(h.store.getSnapshot().initialized, true);
});

test('saved open validates the native record ID, preserves the old root on failure and refreshes records after success', async () => {
  const h = restoringHarness(), a = root();
  await h.pick(a); await h.store.loadRecords();
  const old = h.store.capture(), missing = { code: 'workspaceRecordMissing' };
  h.platform.openSavedWorkspace = async (id) => { assert.equal(id, 'missing'); throw missing; };
  await assert.rejects(h.store.openSaved('missing'), (error) => error === missing);
  assert.equal(h.store.capture(), old);
  assert.equal(h.store.getSnapshot().rootError, missing);
  assert.equal(h.store.getSnapshot().openingSaved, false);
  h.platform.openSavedWorkspace = async (id) => { assert.equal(id, 'known'); return root('saved-open'); };
  const before = h.events.filter((event) => event === 'records').length;
  const selected = await h.store.openSaved('known'); await h.store.loadRecords();
  assert.equal(selected.id, 'saved-open');
  assert.equal(h.store.getSnapshot().rootError, null);
  assert.ok(h.events.filter((event) => event === 'records').length > before);
});

test('effect replay keeps pending restoration and restored state; actual disposal releases the root without clearing last', async () => {
  const h = restoringHarness(), holder = { current: null };
  const lease = getStableResource(holder, [h.platform], () => new WorkspaceStore({ platform: h.platform }));
  const store = lease.resource;
  let release = lease.retain();
  const startup = store.initialize(); await settle();
  release(); const replay = getStableResource(holder, [h.platform], () => assert.fail('must retain state'));
  release = replay.retain(); assert.equal(store.initialize(), startup); await settle();
  h.waiting.resolve({ root: root('restored'), warning: null }); await startup;
  const token = store.capture();
  release(); const replayAgain = getStableResource(holder, [h.platform], () => assert.fail('must retain restored state'));
  release = replayAgain.retain(); await store.initialize(); await settle();
  assert.equal(store.capture(), token);
  assert.equal(store.getSnapshot().restored, true);
  assert.equal(h.events.filter((event) => event === 'restore').length, 1);
  release(); await settle();
  assert.deepEqual(h.released, [token.id]);
  assert.deepEqual(h.closed, []);
  assert.equal(store.isCurrent(token), false);
});

test('dispose during restoration cancels it and releases only its late registration without publishing', async () => {
  const h = restoringHarness(); let updates = 0; h.store.subscribe(() => updates++);
  const startup = h.store.initialize(); await settle();
  h.store.dispose(); const before = updates;
  h.waiting.resolve({ root: root('late'), warning: null }); await startup;
  assert.equal(updates, before);
  assert.deepEqual(h.released, ['late']);
  assert.deepEqual(h.closed, []);
  assert.equal(h.calls.length, 0);
  assert.ok(h.events.includes('cancel'));
});
