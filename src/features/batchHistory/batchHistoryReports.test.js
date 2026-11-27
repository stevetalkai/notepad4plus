import test from 'node:test';
import assert from 'node:assert/strict';
import { BatchHistoryStore } from './BatchHistoryStore.js';
import { acceptBatchHistory, historyErrors, restorableHistory } from './batchHistoryState.js';
import { acceptHistoryReportPage } from './batchHistoryReports.js';
import { historyReportError } from './batchHistoryPresentation.js';

const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const settle = () => new Promise(resolve => setImmediate(resolve));
const root = { id: 'workspace', rootId: 'directory', path: '/root' };
function run(id = 'run') {
  return { id, operationKind: 'batchScript', batchReportAvailable: true, query: '', createdAtMillis: 1,
    finishedAtMillis: 2, expiresAtMillis: null, plannedFileCount: 3, totalMatches: 0,
    modifiedCount: 0, restorableFiles: 0, cancelled: false, finished: true, active: false, error: null, files: [],
    batch: { scriptId: 'script', scriptName: '用户原名', mode: 'preview', isPreview: true, processedFiles: 3,
      linesAdded: 2, linesDeleted: 1, errorDetails: [{ relativePath: 'failure.txt',
        error: { code: 'scriptResultTimeout', detail: 'native internal detail' } }],
      summary: { totalFiles: 3, transformedCount: 1, analyzedCount: 1,
        noChangeCount: 0, errorCount: 1, skippedCount: 0, elapsedSeconds: 0.2 } } };
}
const row = index => ({ id: `row-${index}`, fileName: `文件${index}.txt`, relativePath: `a\\b/${index}.txt`,
  status: ['dryRunPreview', 'analyzed', 'error'][index], summary: { title: '原样摘要', detail: '用户内容' },
  diagnostics: [{ id: 'diagnostic', line: 2, startColumn: 3, endColumn: 4, severity: 'warning', message: '原样诊断', excerpt: '原样片段' }],
  error: index === 2 ? { code: 'scriptResultTimeout', detail: 'native internal detail' } : null, backupFileId: null });
const page = (request, files, totalFiles = 3) => ({ ...request, totalFiles, files, hasMore: request.offset + files.length < totalFiles });
function harness(context) {
  let currentRoot = root;
  const subscribers = new Set(), queue = [], calls = [];
  const platform = { listWorkspaceReplaceHistory: async request => ({ workspaceId: request.workspaceId,
    runs: [run(), run('another')], warnings: [], prunedRuns: 0 }),
    readWorkspaceBatchHistoryResults: async request => { calls.push(request); return queue.length ? queue.shift()(request) : page(request, [row(0), row(1), row(2)].slice(request.offset)); } };
  const workspace = { platform, capture: () => currentRoot, isCurrent: value => value === currentRoot && !!value,
    subscribe: fn => { subscribers.add(fn); return () => subscribers.delete(fn); } };
  const session = { entries: new Map(), subscribe: () => () => {}, getSnapshot: () => ({ documents: [] }) };
  const store = new BatchHistoryStore({ workspace, documentSession: session }); store.connect();
  context.after(() => store.dispose());
  return { store, calls, queue, changeRoot: value => { currentRoot = value; subscribers.forEach(fn => fn()); } };
}

test('History mode and category totals stay actual, old script history remains readable and preview cannot restore', () => {
  const dto = { workspaceId: root.id, runs: [run()], warnings: [], prunedRuns: 0 };
  const accepted = acceptBatchHistory(dto, root).runs[0];
  assert.equal(accepted.batch.mode, 'preview'); assert.equal(accepted.batch.processedFiles, 3);
  assert.equal(accepted.batch.linesAdded, 2); assert.equal(restorableHistory(accepted), false);
  assert.equal(accepted.expiresAtMillis, null);
  assert.deepEqual(historyErrors(accepted), [{ code: 'scriptResultTimeout', detail: 'native internal detail', name: 'failure.txt' }]);
  assert.equal(accepted.batch.errorDetails[0].error.detail, 'native internal detail');
  assert.ok(historyReportError(accepted.batch.errorDetails[0].error).includes('native internal detail'));
  const legacy = structuredClone(dto);
  delete legacy.runs[0].batchReportAvailable;
  for (const key of ['mode', 'isPreview', 'processedFiles', 'linesAdded', 'linesDeleted']) delete legacy.runs[0].batch[key];
  const old = acceptBatchHistory(legacy, root).runs[0];
  assert.equal(old.batchReportAvailable, false); assert.equal(old.batch.mode, null); assert.equal(old.batch.processedFiles, 3);
  for (const mutate of [value => { value.batch.mode = 'execution'; }, value => { value.batch.processedFiles = 2; },
    value => { value.batch.linesAdded = -1; }, value => { delete value.batch.mode; },
    value => { value.batch.errorDetails = Array(4).fill(value.batch.errorDetails[0]); },
    value => { value.batch.errorDetails[0].error.code = ''; },
    value => { value.batch.errorDetails[0].error.detail = {}; }]) {
    const bad = structuredClone(run()); mutate(bad);
    assert.equal(acceptBatchHistory({ ...dto, runs: [bad] }, root), null);
  }
});

test('Historical report pages preserve user summary and diagnostics but reject foreign IDs, wrong counts and preview backup claims', () => {
  const selected = acceptBatchHistory({ workspaceId: root.id, runs: [run()], warnings: [], prunedRuns: 0 }, root).runs[0];
  const request = { workspaceId: root.id, runId: selected.id, offset: 0 }, value = page(request, [row(0), row(1), row(2)]);
  const accepted = acceptHistoryReportPage(value, root, selected, 0, []);
  assert.equal(accepted.files[0].summary.title, '原样摘要'); assert.equal(accepted.files[1].diagnostics[0].excerpt, '原样片段');
  assert.equal(accepted.files[2].error.detail, 'native internal detail');
  assert.ok(historyReportError({ code: 'nativeIOUnknown', detail: '具体读取原因' }).includes('具体读取原因'));
  assert.ok(Object.isFrozen(accepted.files[0].diagnostics[0]));
  for (const mutate of [value => { value.runId = 'foreign'; }, value => { value.totalFiles = 4; },
    value => { value.files[0].backupFileId = 'foreign-backup'; }, value => { value.files[1].id = value.files[0].id; },
    value => { value.files[0].diagnostics[0].line = 0; }, value => { value.files[2].error.detail = {}; }]) {
    const bad = structuredClone(value); mutate(bad); assert.throws(() => acceptHistoryReportPage(bad, root, selected, 0, []));
  }
});

test('Paginated report failure keeps earlier rows and retries the same next offset without reloading any document', async context => {
  const h = harness(context); h.queue.push(request => page(request, [row(0)]));
  await h.store.load(); h.store.openDetails('run'); await settle();
  assert.equal(h.store.getSnapshot().reports.length, 1); h.store.toggleReport('row-0');
  h.queue.push(() => { throw { code: 'workspaceReplaceBackupCorrupt' }; });
  await h.store.loadMoreReports(); assert.equal(h.store.getSnapshot().reports.length, 1);
  assert.equal(h.store.getSnapshot().expandedReportId, 'row-0'); assert.ok(h.store.getSnapshot().reportError);
  await h.store.loadMoreReports(); assert.equal(h.store.getSnapshot().reports.length, 3);
  assert.deepEqual(h.calls.map(request => request.offset), [0, 1, 1]); assert.equal(h.store.getSnapshot().reportHasMore, false);
});

test('Switching run, closing details, changing root and disposal reject late report data without reviving old panels', async context => {
  for (const action of ['run', 'close', 'root', 'dispose']) {
    const h = harness(context), pending = deferred(); h.queue.push(() => pending.promise);
    await h.store.load(); h.store.openDetails('run'); await settle();
    if (action === 'run') { h.store.openDetails('another'); await settle(); }
    if (action === 'close') h.store.closeDetails();
    if (action === 'root') h.changeRoot({ id: 'other', path: '/other' });
    if (action === 'dispose') h.store.dispose();
    const before = h.store.getSnapshot(); pending.resolve(page(h.calls[0], [row(0), row(1), row(2)])); await settle();
    assert.equal(h.store.getSnapshot(), before); h.store.dispose();
  }
});
