import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptFixture, resultOf, deferred, flushScriptTasks } from './scriptTestSupport.js';
import { calculateTextDiff } from '../textDiff/calculateTextDiff.js';

function heldDiff() {
  const wait = deferred(), requests = [];
  let cancels = 0, disposals = 0, active = false;
  return { wait, requests, get cancels() { return cancels; }, get disposals() { return disposals; },
    async compute(...args) { active = true; requests.push(args); try { return await wait.promise; } finally { active = false; } },
    cancel() { if (!active) return false; active = false; cancels++; wait.reject({ code: 'scriptCancelled' }); return true; },
    dispose() { disposals++; this.cancel(); } };
}

async function startDiff(f, text = 'new') {
  const run = f.run(); await flushScriptTasks(); await f.complete(resultOf({ text }));
  return { run };
}

test('no preview or apply is available while the complete diff is still computing', async t => {
  const diffClient = heldDiff(), f = scriptFixture({ diffClient }); t.after(f.dispose);
  const { run } = await startDiff(f);
  assert.equal(f.controller.getSnapshot().busy, true); assert.equal(f.controller.getSnapshot().preview, null);
  assert.equal((await f.controller.applyPreview()).applied, false);
  assert.equal(await f.run(), null); assert.deepEqual(diffClient.requests[0], ['old', 'new']);
  diffClient.wait.resolve(calculateTextDiff('old', 'new')); await run;
  const preview = f.controller.getSnapshot().preview;
  assert.deepEqual(preview.diffSummary, { addedLines: 1, removedLines: 1, unchangedLines: 0, changedLines: 2, hasChanges: true });
  assert.equal(preview.sideBySideRows.length, 1); assert.equal(f.model.getValue(), 'old');
  assert.equal((await f.controller.applyPreview()).applied, true); assert.equal(f.model.getValue(), 'new');
  await f.model.undo(); assert.equal(f.model.getValue(), 'old');
});

test('cancel terminates difference work and cannot publish its late result', async t => {
  const diffClient = heldDiff(), f = scriptFixture({ diffClient }); t.after(f.dispose);
  const { run } = await startDiff(f);
  assert.equal(f.controller.cancel(), true); assert.equal(diffClient.cancels, 1);
  assert.equal(await run, null); assert.equal(f.controller.getSnapshot().busy, false);
  assert.equal(f.controller.getSnapshot().preview, null); assert.equal(f.model.canUndo(), false);
});

test('editing the document during difference work cancels it permanently, even after undo', async t => {
  const diffClient = heldDiff(), f = scriptFixture({ diffClient }); t.after(f.dispose);
  const { run } = await startDiff(f);
  f.model.replaceUndoable('edited', 'LF'); await f.model.undo();
  assert.equal(await run, null); assert.equal(diffClient.cancels, 1);
  assert.equal(f.controller.getSnapshot().error.code, 'scriptInputChanged');
  assert.equal(f.controller.getSnapshot().preview, null); assert.equal(f.model.getValue(), 'old');
});

test('switching the source tab away and back cancels a pending difference', async t => {
  const diffClient = heldDiff(), f = scriptFixture({ diffClient,
    documents: [{ id: 'source', text: 'old', name: 'a.txt' }, { id: 'other', text: 'other', name: 'b.txt' }] });
  t.after(f.dispose); const { run } = await startDiff(f);
  f.session.activate('other'); f.session.activate('source');
  assert.equal(await run, null); assert.equal(diffClient.cancels, 1);
  assert.equal(f.controller.getSnapshot().preview, null);
});

test('a difference error leaves the document intact and cannot create an applicable preview', async t => {
  const diffClient = heldDiff(), f = scriptFixture({ diffClient }); t.after(f.dispose);
  const { run } = await startDiff(f);
  diffClient.wait.reject({ code: 'scriptDiffFailed' }); assert.equal(await run, null);
  assert.equal(f.controller.getSnapshot().error.code, 'scriptDiffFailed');
  assert.equal(f.controller.getSnapshot().busy, false); assert.equal(f.controller.getSnapshot().preview, null);
  assert.equal(f.model.getValue(), 'old'); assert.equal(f.model.canUndo(), false);
});

test('disposal cancels difference work without publishing any late result', async () => {
  const diffClient = heldDiff(), f = scriptFixture({ diffClient });
  const { run } = await startDiff(f); f.dispose();
  assert.equal(await run, null); assert.equal(diffClient.disposals, 1);
  assert.equal(f.controller.getSnapshot().preview, null);
});

test('unchanged transforms and analysis do not start any difference worker', async t => {
  const diffClient = heldDiff(), f = scriptFixture({ diffClient }); t.after(f.dispose);
  const { run } = await startDiff(f, 'old'); await run;
  const analysis = f.run(); await flushScriptTasks();
  await f.complete(resultOf({ shouldApplyText: false, text: 'ignored', mode: 'analyze', logs: ['log'] })); await analysis;
  assert.equal(diffClient.requests.length, 0); assert.equal(f.controller.getSnapshot().preview, null);
  assert.equal(f.controller.getSnapshot().report.result.logs[0], 'log');
});

for (const [old, modified] of [['é', 'e\u0301'], ['a\r\nb', 'a\nb']]) {
  test(`normalized unchanged text does not offer a zero-change preview: ${JSON.stringify(old)}`, async t => {
    const f = scriptFixture({ documents: [{ id: 'source', text: old, name: 'a.txt' }] }); t.after(f.dispose);
    const { run } = await startDiff(f, modified); await run;
    assert.equal(f.controller.getSnapshot().preview, null);
    assert.equal(f.controller.getSnapshot().notice.code, 'scriptNoTextChange');
    assert.equal((await f.controller.applyPreview()).applied, false);
    assert.equal(f.model.getValue(), old); assert.equal(f.model.canUndo(), false);
  });
}

test('a completed report survives difference failure and is presented exactly once', async t => {
  const diffClient = heldDiff(), reports = [], f = scriptFixture({ diffClient, onReport: report => reports.push(report) }); t.after(f.dispose);
  const run = f.run(); await flushScriptTasks();
  await f.complete(resultOf({ summary: { title: 'Kept', detail: 'report' }, copyText: 'copy', logs: ['log'] }));
  assert.equal(reports.length, 1); assert.equal(f.controller.getSnapshot().report.result.copyText, 'copy');
  diffClient.wait.reject({ code: 'scriptDiffFailed' }); await run;
  assert.equal(reports.length, 1); assert.equal(f.controller.getSnapshot().report.valid, true);
  assert.equal(f.controller.getSnapshot().report.result.summary.title, 'Kept');
  assert.equal(f.controller.getSnapshot().preview, null); assert.equal(f.model.getValue(), 'old');
});
