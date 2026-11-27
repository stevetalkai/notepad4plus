import test from 'node:test';
import assert from 'node:assert/strict';
import { clearRecentWorkspaceRecords, handleWorkspaceRecordAction } from './workspaceRecordActions.js';

function fixture(recent = [{ id: 'A' }, { id: 'B' }]) {
  const events = [];
  const state = { records: { recent, favorites: [{ id: 'A' }] } };
  const workspace = { getSnapshot: () => state,
    clearRecent: async () => { events.push('clear'); state.records.recent = []; },
    loadRecords: async () => { events.push('list'); },
    openSaved: async (id) => { events.push(['open', id]); return { id: 'root' }; },
    toggleFavorite: async () => { events.push('favorite'); } };
  return { events, state, workspace };
}

test('clear asks about the exact recent count and preserves favorites', async () => {
  const { workspace, state, events } = fixture();
  assert.equal(await clearRecentWorkspaceRecords(workspace, async (dialog) => {
    assert.equal(dialog.type, 'confirm');
    assert.ok(dialog.message.includes('2'));
    assert.ok(dialog.approveLabel);
    return 'ok';
  }), true);
  assert.deepEqual(events, ['clear']);
  assert.deepEqual(state.records.favorites, [{ id: 'A' }]);
});

test('cancel and no recent records perform no clearing', async () => {
  const first = fixture();
  assert.equal(await clearRecentWorkspaceRecords(first.workspace, async () => 'cancel'), false);
  assert.deepEqual(first.events, []);
  const empty = fixture([]);
  assert.equal(await clearRecentWorkspaceRecords(empty.workspace, () => { throw Error('should not prompt'); }), false);
});

test('changed recent identities during confirmation reject clearing newly added records', async () => {
  const { workspace, state, events } = fixture();
  await assert.rejects(clearRecentWorkspaceRecords(workspace, async () => {
    state.records.recent = [{ id: 'C' }, { id: 'B' }];
    return 'ok';
  }), { code: 'workspaceRecordsChanged' });
  assert.deepEqual(events, []);
});

test('opening a saved record forwards only its id and reveals sidebar after success', async () => {
  const { workspace, events } = fixture();
  const updates = [];
  assert.equal(await handleWorkspaceRecordAction({ id: 'open-saved-workspace', options: { recordId: 'A' },
    workspace, update: value => updates.push(value) }), true);
  assert.deepEqual(events, [['open', 'A']]);
  assert.deepEqual(updates, [{ sidebar: true }]);
  workspace.openSaved = async () => null;
  await handleWorkspaceRecordAction({ id: 'open-saved-workspace', options: { recordId: 'A' }, workspace,
    update: () => { throw Error('cancelled selection must not change sidebar'); } });
});

test('record chooser refreshes records, keeps cancel inert and opens selected identity', async () => {
  const { workspace, events } = fixture();
  await handleWorkspaceRecordAction({ id: 'workspace-records', workspace, show: async () => 'cancel',
    beforeChange: () => { throw Error('Viewing or cancelling records must not wait for annotation writes'); } });
  assert.deepEqual(events, ['list']);
  await handleWorkspaceRecordAction({ id: 'workspace-records', workspace,
    show: async () => ({ recordId: 'B' }), update: () => events.push('sidebar') });
  assert.deepEqual(events, ['list', 'list', ['open', 'B'], 'sidebar']);
});

test('chooser clear still asks for confirmation and favorite never opens a root', async () => {
  const { workspace, events } = fixture();
  const types = [];
  await handleWorkspaceRecordAction({ id: 'workspace-records', workspace, show: async dialog => {
    types.push(dialog.type);
    return dialog.type === 'workspace-records' ? 'clear' : 'ok';
  } });
  assert.deepEqual(types, ['workspace-records', 'confirm']);
  await handleWorkspaceRecordAction({ id: 'toggle-workspace-favorite', workspace });
  assert.deepEqual(events, ['list', 'clear', 'favorite']);
});

test('a failed refresh still opens the chooser with cached records and its warning', async () => {
  const { workspace, state, events } = fixture();
  const warning = { code: 'workspaceRecordsRead' };
  workspace.loadRecords = async () => { state.recordsWarning = warning; throw warning; };
  await handleWorkspaceRecordAction({ id: 'workspace-records', workspace, show: async (dialog) => {
    assert.equal(dialog.type, 'workspace-records');
    assert.deepEqual(dialog.workspace.getSnapshot().records.recent, [{ id: 'A' }, { id: 'B' }]);
    assert.equal(dialog.workspace.getSnapshot().recordsWarning, warning);
    return { recordId: 'B' };
  }, update: () => events.push('sidebar') });
  assert.deepEqual(events, [['open', 'B'], 'sidebar']);
});

for (const id of ['open-saved-workspace', 'workspace-records']) test(`${id} retains the current root when annotations are rejected, then opens after a successful retry`, async () => {
  const { workspace, events } = fixture();
  let rejected = true;
  const run = () => handleWorkspaceRecordAction({ id, options: { recordId: 'B' }, workspace,
    show: async () => ({ recordId: 'B' }), update: () => events.push('sidebar'),
    beforeChange: async () => { events.push('flush'); if (rejected) throw { code: 'workspaceAnnotationsWrite' }; } });
  await assert.rejects(run(), { code: 'workspaceAnnotationsWrite' });
  assert.deepEqual(events, id === 'workspace-records' ? ['list', 'flush'] : ['flush']);
  rejected = false; events.length = 0;
  await run();
  assert.deepEqual(events, [...(id === 'workspace-records' ? ['list'] : []), 'flush', ['open', 'B'], 'sidebar']);
});
