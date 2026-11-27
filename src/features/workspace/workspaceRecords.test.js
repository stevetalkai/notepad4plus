import test from 'node:test';
import assert from 'node:assert/strict';
import { deferred, harness, root, settle } from './workspaceTestSupport.js';

const record = (id) => ({ id, name: id, path: `/generated/${id}` });
const snapshot = (recent = [], favorites = [], warning = null) => ({ recent, favorites, warning });

test('legacy injected platforms initialize once with empty records without requiring a restore API', async () => {
  const h = harness();
  const first = h.store.initialize();
  assert.equal(h.store.initialize(), first);
  await first;
  assert.deepEqual(h.store.getSnapshot().records, { recent: [], favorites: [] });
  assert.equal(h.store.getSnapshot().initialized, true);
  assert.equal(h.store.getSnapshot().restoring, false);
  assert.equal(h.store.getSnapshot().recordsLoading, false);
  assert.equal(h.store.getSnapshot().restoreWarning, null);
  await h.pick();
  assert.ok(h.store.capture());
});

test('duplicate record reads merge, retain native order and all favorites, and recover after a read failure', async () => {
  const h = harness(), waiting = deferred();
  let reads = 0;
  h.platform.listWorkspaceRecords = () => { reads++; return waiting.promise; };
  const first = h.store.loadRecords();
  assert.equal(h.store.loadRecords(), first);
  assert.equal(h.store.getSnapshot().recordsLoading, true);
  const native = snapshot(Array.from({ length: 5 }, (_, index) => record(`recent-${4 - index}`)),
    Array.from({ length: 12 }, (_, index) => record(`favorite-${11 - index}`)));
  waiting.resolve(native); await first;
  assert.equal(reads, 1);
  assert.deepEqual(h.store.getSnapshot().records.recent, native.recent);
  assert.deepEqual(h.store.getSnapshot().records.favorites, native.favorites);
  const previous = h.store.getSnapshot().records;
  const denied = { code: 'workspaceRecordsRead', detail: 'generated unreadable records' };
  h.platform.listWorkspaceRecords = () => { throw denied; };
  await assert.rejects(h.store.loadRecords(), (error) => error === denied);
  assert.equal(h.store.getSnapshot().records, previous);
  assert.equal(h.store.getSnapshot().recordsWarning, denied);
  assert.equal(h.store.getSnapshot().recordsLoading, false);
  h.platform.listWorkspaceRecords = () => snapshot([record('recovered')]);
  await h.store.loadRecords();
  assert.equal(h.store.getSnapshot().recordsWarning, null);
  assert.equal(h.store.getSnapshot().records.recent[0].id, 'recovered');
});

test('favorite and clear operations serialize behind a record read; duplicate actions never toggle twice or clear twice', async () => {
  const h = harness(), a = { ...root(), recordId: 'saved-a' };
  await h.pick(a); await h.store.loadRecords();
  const waiting = deferred(), calls = [];
  let current = snapshot([record('saved-a'), record('other')]);
  h.platform.listWorkspaceRecords = () => { calls.push('read'); return waiting.promise; };
  h.platform.toggleWorkspaceFavorite = (workspaceId) => {
    calls.push(`favorite:${workspaceId}`);
    current = snapshot(current.recent, [record('saved-a')]); return current;
  };
  h.platform.clearRecentWorkspaces = () => { calls.push('clear'); current = snapshot([], current.favorites); return current; };
  const read = h.store.loadRecords(), favorite = h.store.toggleFavorite(), clear = h.store.clearRecent();
  assert.equal(h.store.toggleFavorite(), favorite);
  assert.equal(h.store.clearRecent(), clear);
  assert.equal(h.store.getSnapshot().recordsBusy, true);
  await settle(); assert.deepEqual(calls, ['read']);
  waiting.resolve(current); await Promise.all([read, favorite, clear]);
  assert.deepEqual(calls, ['read', `favorite:${a.id}`, 'clear']);
  assert.deepEqual(h.store.getSnapshot().records, { recent: [], favorites: [record('saved-a')] });
  assert.equal(h.store.getSnapshot().recordsBusy, false);
  assert.equal(h.store.getSnapshot().recordsLoading, false);
  assert.equal(h.store.capture().id, a.id);
  assert.deepEqual(h.closed, []);
});

test('failed record mutations keep valid records and release their lock so the next mutation can run', async () => {
  const h = harness(), a = root();
  await h.pick(a); await h.store.loadRecords();
  h.platform.listWorkspaceRecords = () => snapshot([record('a')], [record('favorite')]);
  await h.store.loadRecords(); const previous = h.store.getSnapshot().records;
  const denied = { code: 'workspaceRecordsWrite' };
  h.platform.toggleWorkspaceFavorite = () => { throw denied; };
  h.platform.clearRecentWorkspaces = async () => { throw denied; };
  await assert.rejects(h.store.toggleFavorite(), (error) => error === denied);
  await assert.rejects(h.store.clearRecent(), (error) => error === denied);
  assert.equal(h.store.getSnapshot().records, previous);
  assert.equal(h.store.getSnapshot().recordsWarning, denied);
  assert.equal(h.store.getSnapshot().recordsBusy, false);
  h.platform.clearRecentWorkspaces = () => snapshot([], previous.favorites);
  await h.store.clearRecent();
  assert.deepEqual(h.store.getSnapshot().records.favorites, previous.favorites);
  assert.equal(h.store.getSnapshot().recordsWarning, null);
});

test('a record read started before root selection cannot overwrite the selected root’s new recent list', async () => {
  const h = harness(), waiting = deferred(), newer = deferred(), a = root();
  let reads = 0;
  h.platform.listWorkspaceRecords = () => ++reads === 1 ? waiting.promise : newer.promise;
  const old = h.store.loadRecords(); await settle();
  await h.pick(a);
  waiting.resolve(snapshot([record('stale')])); await old;
  assert.deepEqual(h.store.getSnapshot().records.recent, []);
  newer.resolve(snapshot([record('current')])); await h.store.loadRecords();
  assert.equal(reads, 2);
  assert.equal(h.store.getSnapshot().records.recent[0].id, 'current');
});

test('pick and close refresh records; record warnings never convert successful directory selection into failure', async () => {
  const h = harness(), a = root();
  const denied = { code: 'workspaceRecordsRead' };
  let reads = 0;
  h.platform.listWorkspaceRecords = () => { reads++; throw denied; };
  const selected = await h.pick(a); await h.store.loadRecords().catch(() => {});
  assert.equal(selected, h.store.capture());
  assert.equal(h.store.getSnapshot().recordsWarning, denied);
  assert.equal(h.store.getSnapshot().rootError, null);
  const before = reads;
  h.platform.listWorkspaceRecords = () => { reads++; return snapshot([record('a')], [record('favorite')]); };
  assert.equal(await h.store.close(), true); await h.store.loadRecords();
  assert.ok(reads > before);
  assert.equal(h.store.capture(), null);
  assert.deepEqual(h.store.getSnapshot().records, { recent: [record('a')], favorites: [record('favorite')] });
});

test('a native write warning retains its returned in-memory result and exposes the exact warning', async () => {
  const h = harness(); await h.pick(); await h.store.loadRecords();
  const warning = { code: 'workspaceRecordsWrite', detail: 'generated disk write failure' };
  h.platform.toggleWorkspaceFavorite = () => snapshot([record('a')], [record('a')], warning);
  await h.store.toggleFavorite();
  assert.equal(h.store.getSnapshot().records.favorites[0].id, 'a');
  assert.equal(h.store.getSnapshot().recordsWarning, warning);
  assert.equal(h.store.getSnapshot().recordsBusy, false);
});
