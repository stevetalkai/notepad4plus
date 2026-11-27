import test from 'node:test';
import assert from 'node:assert/strict';
import { BatchHistoryStore } from './BatchHistoryStore.js';

const root = id => ({ id: id ?? 'workspace-a', rootId: 'directory-root', path: '/workspace' });
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const settle = async () => { await Promise.resolve(); await Promise.resolve(); };
function run(id = 'run-a') {
  const now = Date.now();
  return { id, query: 'needle', createdAtMillis: now - 1000, finishedAtMillis: now - 500,
    expiresAtMillis: now + 86400000, plannedFileCount: 1, totalMatches: 3, modifiedCount: 1,
    restorableFiles: 1, cancelled: false, finished: true, active: false, error: null,
    files: [{ id: `${id}-file`, relativePath: 'one.txt', state: 'written', matchCount: 3, restoredAtMillis: null, error: null }] };
}
const history = (workspaceId = 'workspace-a', runs = [run()]) => ({ workspaceId, runs, warnings: [], prunedRuns: 0 });
const preview = (workspaceId = 'workspace-a', runId = 'run-a', fileId = `${runId}-file`) => ({
  workspaceId, runId, fileId, name: 'one.txt', relativePath: 'one.txt', backupText: 'original', currentText: 'later edit' });

function harness() {
  const calls = [], loads = [], comparisons = [], workspaceListeners = new Set(), documentListeners = new Set();
  const platform = {
    listWorkspaceReplaceHistory: request => { calls.push({ kind: 'load', request }); return loads.shift()?.(request) ?? history(request.workspaceId); },
    readWorkspaceReplaceHistoryFile: request => { calls.push({ kind: 'compare', request }); return comparisons.shift()?.(request) ?? preview(request.workspaceId, request.runId, request.fileId); },
  };
  const workspace = { root: root(), platform, closing: false, restoring: false,
    capture() { return this.root; },
    isCurrent(value) { return value === this.root && !!value && !this.closing && !this.restoring; },
    subscribe(listener) { workspaceListeners.add(listener); return () => workspaceListeners.delete(listener); },
    replaceRoot(value) { this.root = value; workspaceListeners.forEach(listener => listener()); },
  };
  const documentSession = { entries: new Map(), disposed: false, restoring: false,
    getSnapshot: () => ({ documents: [] }),
    subscribe(listener) { documentListeners.add(listener); return () => documentListeners.delete(listener); },
  };
  const diffClient = { compute: async () => ({ rows: [], pairedRows: [], summary: { changedLineCount: 1 } }), cancel() {}, dispose() {} };
  const store = new BatchHistoryStore({ workspace, documentSession, platform, diffClient });
  store.connect();
  return { store, workspace, documentSession, workspaceListeners, documentListeners, calls, loads, comparisons };
}

test('History loading accepts safe data and comparisons use only native opaque selection IDs', async () => {
  const h = harness(); await h.store.load(); h.store.openDetails('run-a');
  const result = await h.store.compare('run-a-file');
  assert.equal(result.currentText, 'later edit');
  assert.deepEqual(h.calls, [
    { kind: 'load', request: { workspaceId: 'workspace-a' } },
    { kind: 'compare', request: { workspaceId: 'workspace-a', runId: 'run-a', fileId: 'run-a-file' } }]);
  assert.equal(h.store.getSnapshot().loading, false); assert.equal(h.store.getSnapshot().comparing, false);
  assert.equal(h.store.getSnapshot().comparisonFocus, 'diff'); assert.equal(result.diff.summary.changedLineCount, 1);
  h.store.setComparisonFocus('list'); assert.equal(h.store.getSnapshot().comparisonFocus, 'list');
  h.store.closeComparison(); assert.equal(h.store.getSnapshot().comparison, null); assert.equal(h.store.getSnapshot().open, true);
  h.store.dispose();
});

test('A wrong-root or malformed history response cannot replace existing accepted rows', async () => {
  const h = harness(); await h.store.load(); const rows = h.store.getSnapshot().runs;
  for (const value of [history('other-root'), history('workspace-a', [{ ...run(), modifiedCount: 100 }])]) {
    h.loads.push(() => value); assert.equal(await h.store.load(), null);
    assert.equal(h.store.getSnapshot().runs, rows);
    assert.equal(h.store.getSnapshot().error.code, 'workspaceReplaceBackupCorrupt');
    assert.equal(h.store.getSnapshot().loading, false);
  }
  h.store.dispose();
});

test('A second load supersedes both late success and failure from the first load', async () => {
  for (const fail of [false, true]) {
    const h = harness(), pending = deferred(); h.loads.push(() => pending.promise);
    const old = h.store.load(); h.loads.push(() => history('workspace-a', [run('run-new')]));
    await h.store.load();
    if (fail) pending.reject({ code: 'io', detail: 'old failure' }); else pending.resolve(history());
    assert.equal(await old, null);
    assert.equal(h.store.getSnapshot().runs[0].id, 'run-new'); assert.equal(h.store.getSnapshot().error, null);
    h.store.dispose();
  }
});

for (const action of ['replaceRoot', 'closeRoot', 'dispose']) {
  test(`${action} prevents late history success and failure from repopulating rows`, async () => {
    for (const fail of [false, true]) {
      const h = harness(), pending = deferred(); h.loads.push(() => pending.promise);
      const loading = h.store.load();
      if (action === 'replaceRoot') h.workspace.replaceRoot(root('workspace-b'));
      if (action === 'closeRoot') h.workspace.replaceRoot(null);
      if (action === 'dispose') h.store.dispose();
      const before = h.store.getSnapshot();
      if (fail) pending.reject({ code: 'io' }); else pending.resolve(history());
      assert.equal(await loading, null); assert.equal(h.store.getSnapshot(), before);
      assert.equal(h.store.getSnapshot().runs.length, 0);
      h.store.dispose();
    }
  });
}

test('Selecting a different run invalidates both late comparison success and failure', async () => {
  for (const stage of ['native', 'diff']) for (const fail of [false, true]) {
    const h = harness(); h.loads.push(() => history('workspace-a', [run(), run('run-b')]));
    await h.store.load(); h.store.openDetails('run-a'); const pending = deferred();
    if (stage === 'native') h.comparisons.push(() => pending.promise);
    else h.store.diffClient.compute = () => pending.promise;
    const comparing = h.store.compare('run-a-file'); if (stage === 'diff') await settle();
    h.store.openDetails('run-b'); const before = h.store.getSnapshot();
    if (fail) pending.reject({ code: 'io' }); else pending.resolve(stage === 'native' ? preview() : { rows: [], pairedRows: [], summary: {} });
    assert.equal(await comparing, null); assert.equal(h.store.getSnapshot(), before);
    assert.equal(h.store.getSnapshot().selected.id, 'run-b'); assert.equal(h.store.getSnapshot().comparison, null);
    h.store.dispose();
  }
});

for (const action of ['closeComparison', 'closeDetails', 'replaceRoot', 'closeRoot', 'dispose']) {
  test(`${action} ignores a late comparison without restoring a closed details panel`, async () => {
    for (const stage of ['native', 'diff']) {
    const h = harness(); await h.store.load(); h.store.openDetails('run-a'); const pending = deferred();
    if (stage === 'native') h.comparisons.push(() => pending.promise);
    else h.store.diffClient.compute = () => pending.promise;
    const comparing = h.store.compare('run-a-file'); if (stage === 'diff') await settle();
    if (action === 'closeComparison') h.store.closeComparison();
    if (action === 'closeDetails') h.store.closeDetails();
    if (action === 'replaceRoot') h.workspace.replaceRoot(root('workspace-b'));
    if (action === 'closeRoot') h.workspace.replaceRoot(null);
    if (action === 'dispose') h.store.dispose();
    const before = h.store.getSnapshot(); pending.resolve(stage === 'native' ? preview() : { rows: [], pairedRows: [], summary: {} });
    assert.equal(await comparing, null); assert.equal(h.store.getSnapshot(), before);
    assert.equal(h.store.getSnapshot().comparison, null);
    h.store.dispose();
    }
  });
}

test('A comparison response must match selected root, run and file IDs', async () => {
  const h = harness(); await h.store.load(); h.store.openDetails('run-a');
  for (const value of [preview('other'), preview('workspace-a', 'foreign'), preview('workspace-a', 'run-a', 'foreign')]) {
    h.comparisons.push(() => value); assert.equal(await h.store.compare('run-a-file'), null);
    assert.equal(h.store.getSnapshot().comparison, null);
    assert.equal(h.store.getSnapshot().error.code, 'workspaceReplaceBackupCorrupt');
    assert.equal(h.store.getSnapshot().comparing, false);
  }
  const before = h.calls.length;
  assert.equal(await h.store.compare('foreign-file'), null); assert.equal(h.calls.length, before);
  h.store.dispose();
});

test('Reloading rows without the selected run closes details and invalidates a pending comparison', async () => {
  const h = harness(); await h.store.load(); h.store.openDetails('run-a'); const pending = deferred();
  h.comparisons.push(() => pending.promise); const comparing = h.store.compare('run-a-file');
  h.loads.push(() => history('workspace-a', [])); await h.store.load();
  assert.equal(h.store.getSnapshot().open, false); assert.equal(h.store.getSnapshot().selected, null);
  const before = h.store.getSnapshot(); pending.resolve(preview()); await comparing;
  assert.equal(h.store.getSnapshot(), before); h.store.dispose();
});

test('Without a restore extension the history offers no restoration and never invokes one', async () => {
  const h = harness(); await h.store.load(); h.store.openDetails('run-a');
  assert.equal(h.store.canRestore(), false);
  const before = h.calls.length; assert.equal(await h.store.restore(), null);
  assert.equal(h.store.getSnapshot().error, null);
  assert.equal(h.calls.length, before); assert.equal(h.store.getSnapshot().restoring, false);
  assert.equal(h.documentSession.entries.size, 0); h.store.dispose();
});

test('Blocked and unavailable roots never invoke history loading or open unknown selection', async () => {
  const h = harness(); h.store.setBlocked(true); h.store.setExpanded(true);
  assert.equal(await h.store.load(), null); assert.equal(h.calls.length, 0);
  h.store.openDetails('unknown'); assert.equal(h.store.getSnapshot().open, false);
  h.store.setBlocked(false); h.workspace.replaceRoot(null);
  assert.equal(await h.store.load(), null); assert.equal(h.calls.length, 0); h.store.dispose();
});

test('Disposal removes subscriptions and forbids late publication', async () => {
  const h = harness(); let notifications = 0; const unsubscribe = h.store.subscribe(() => notifications++);
  assert.equal(h.workspaceListeners.size, 1); assert.equal(h.documentListeners.size, 1);
  await h.store.load(); assert.ok(notifications > 0); h.store.dispose();
  assert.equal(h.workspaceListeners.size, 0); assert.equal(h.documentListeners.size, 0);
  const before = h.store.getSnapshot(); const count = notifications;
  h.store.publish({ loading: true }); h.workspace.replaceRoot(root('workspace-b')); await settle();
  assert.equal(h.store.getSnapshot(), before); assert.equal(notifications, count); unsubscribe();
});
