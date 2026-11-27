import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptFixture, resultOf, diagnosticOf, completed, deferred, flushScriptTasks } from './scriptTestSupport.js';
import { AutoSaveCoordinator } from '../documents/AutoSaveCoordinator.js';

async function showResult(f, result = resultOf(), options = {}, script = {}) {
  const run = f.run(options, script); await flushScriptTasks(); await f.complete(result); await run;
  return f.controller.getSnapshot();
}

test('run freezes selected source and locale and defers every edit until apply', async t => {
  const f = scriptFixture(); t.after(f.dispose);
  const source = 'function run(ctx) { return ctx.text.toUpperCase(); }';
  const run = f.run({}, { source, scriptName: 'Upper' }); await flushScriptTasks();
  f.state.locale = 'en';
  assert.equal(f.requests[0].defaultLocale, 'sv'); assert.equal(f.requests[0].source, source);
  assert.equal(f.requests[0].context.text, 'old'); assert.equal(f.model.getValue(), 'old');
  await f.complete(resultOf({ text: 'NEW' })); await run;
  const state = f.controller.getSnapshot(); assert.equal(state.phase, 'idle'); assert.equal(state.busy, false);
  assert.equal(state.preview.original, 'old'); assert.equal(state.preview.modified, 'NEW');
  assert.equal(state.report, null); assert.equal(f.model.getValue(), 'old');
});

test('failure can retain report and changed-text preview without claiming success', async t => {
  const reports = []; const f = scriptFixture({ onReport: value => reports.push(value) }); t.after(f.dispose);
  const state = await showResult(f, resultOf({ status: 'failure', text: 'changed', summary: { title: 'Failure', detail: 'review' } }));
  assert.equal(state.error.code, 'scriptFailed'); assert.equal(state.notice, null);
  assert.equal(state.preview.modified, 'changed'); assert.equal(state.report.result.status, 'failure');
  assert.equal(reports.length, 1); assert.equal(f.model.getValue(), 'old');
});

test('analysis presents report without any editable preview; unchanged transform adds no undo', async t => {
  const f = scriptFixture(); t.after(f.dispose);
  const state = await showResult(f, resultOf({ mode: 'analyze', shouldApplyText: false, text: 'unrelated', logs: ['log'] }));
  assert.equal(state.preview, null); assert.equal(state.report.result.logs[0], 'log');
  f.controller.closeReport();
  await showResult(f, resultOf({ text: 'old' }));
  assert.equal(f.controller.getSnapshot().preview, null); assert.equal(f.controller.getSnapshot().notice.code, 'scriptNoTextChange');
  assert.equal(f.model.canUndo(), false);
});

test('selection result replaces only original UTF16 interval and shifts diagnostics', async t => {
  const f = scriptFixture({ documents: [{ id: 'source', name: 'emoji.txt', text: '前😀后\nend' }] }); t.after(f.dispose);
  f.primary.setSelections([f.selection(1, 4, 1, 2), f.selection(2, 1, 2, 1)]);
  const state = await showResult(f, resultOf({ text: 'X\nY', diagnostics: [diagnosticOf(), diagnosticOf({ line: 2 })] }), { selection: true });
  assert.equal(f.requests[0].context.text, '😀'); assert.equal(state.preview.modified, '前X\nY后\nend');
  assert.deepEqual(state.report.result.diagnostics.map(d => [d.line, d.startColumn]), [[1, 2], [2, 1]]);
  assert.equal(f.model.getValue(), '前😀后\nend');
});

test('invalid selection and externally blocked runs never start a child', async t => {
  const f = scriptFixture(); t.after(f.dispose);
  assert.equal(await f.run({ selection: true }), null); assert.equal(f.controller.getSnapshot().error.code, 'scriptSelectionRequired');
  f.state.blocked = true; assert.equal(await f.run(), null); assert.equal(f.requests.length, 0);
});

test('independent calculation protection is checked before capture and again after the locale wait', async t => {
  let runBlocked = true;
  const locale = deferred();
  const f = scriptFixture({ getRunBlocked: () => runBlocked, platform: { getScriptDefaultLocale: () => locale.promise } });
  t.after(f.dispose); f.state.blocked = true;
  assert.equal(await f.run(), null); assert.equal(f.requests.length, 0);
  runBlocked = false;
  const running = f.run(); assert.equal(f.controller.getSnapshot().busy, true);
  runBlocked = true; locale.resolve('en');
  assert.equal(await running, null); assert.equal(f.requests.length, 0);
  assert.equal(f.controller.getSnapshot().busy, false); assert.equal(f.model.getValue(), 'old');
});

test('allowing calculations during a file operation still cancels an identical-body disk reload', async t => {
  const f = scriptFixture({ getRunBlocked: () => false }); t.after(f.dispose); f.state.blocked = true;
  const running = f.run(); await flushScriptTasks();
  assert.equal(f.requests.length, 1); assert.equal(f.requests[0].context.text, 'old');
  f.model.replaceFromDisk('old', 'LF'); await flushScriptTasks();
  assert.equal(f.controller.getSnapshot().phase, 'stopping'); assert.deepEqual(f.cancelCalls, ['run-1']);
  await f.complete(resultOf({ text: 'late changed', summary: { title: 'late report' } }));
  assert.equal(await running, null);
  assert.equal(f.controller.getSnapshot().preview, null); assert.equal(f.controller.getSnapshot().report, null);
  assert.equal(f.controller.getSnapshot().busy, false); assert.equal(f.model.getValue(), 'old');
});

test('edit during run cancels, keeps stopping occupied, and ignores late success', async t => {
  const f = scriptFixture(); t.after(f.dispose); const run = f.run(); await flushScriptTasks();
  f.model.replaceUndoable('edited', 'LF'); await flushScriptTasks();
  assert.equal(f.controller.getSnapshot().phase, 'stopping'); assert.equal(f.controller.getSnapshot().busy, true);
  assert.equal(await f.run(), null); assert.deepEqual(f.cancelCalls, ['run-1']);
  f.reply({ runId: 'run-1', state: 'stopping' }); await f.tick(); assert.equal(f.controller.getSnapshot().busy, true);
  await f.complete(resultOf({ text: 'late' })); assert.equal(await run, null);
  assert.equal(f.controller.getSnapshot().preview, null); assert.equal(f.controller.getSnapshot().report, null);
  assert.equal(f.model.getValue(), 'edited'); assert.equal(f.controller.getSnapshot().busy, false);
});

test('editing then undo cannot make a completed preview or diagnostic valid again', async t => {
  const f = scriptFixture(); t.after(f.dispose);
  await showResult(f, resultOf({ diagnostics: [diagnosticOf()] }));
  const row = f.controller.getSnapshot().report.result.diagnostics[0];
  f.model.replaceUndoable('edited', 'LF'); await f.model.undo();
  assert.equal(f.model.getValue(), 'old'); assert.equal(f.controller.getSnapshot().preview.valid, false);
  assert.equal(f.controller.getSnapshot().report.valid, false);
  assert.equal(f.controller.revealDiagnostic(row), false);
  assert.equal((await f.controller.applyPreview()).applied, false); assert.equal(f.model.getValue(), 'old');
});

test('primary fullscreen run ignores secondary focus but switching primary away and back invalidates', async t => {
  const f = scriptFixture({ documents: [{ id: 'source', name: 'primary.txt', text: 'primary' }, { id: 'other', name: 'other.txt', text: 'other' }] }); t.after(f.dispose);
  f.split.open('other');
  const run = f.run({ target: f.primaryTarget() }); await flushScriptTasks();
  f.split.focus('secondary'); f.controller.reconcile();
  assert.equal(f.requests[0].context.text, 'primary'); assert.equal(f.cancelCalls.length, 0);
  await f.complete(resultOf({ text: 'primary changed' })); await run;
  assert.equal(f.controller.getSnapshot().preview.valid, true);
  f.session.activate('other'); f.session.activate('source');
  assert.equal(f.controller.getSnapshot().preview.valid, false); assert.equal((await f.controller.applyPreview()).applied, false);
});

test('secondary selection writes only secondary model and focus change alone does not invalidate', async t => {
  const f = scriptFixture({ documents: [{ id: 'source', name: 'primary.txt', text: 'primary' }, { id: 'other', name: 'other.txt', text: 'secondary' }] }); t.after(f.dispose);
  f.split.open('other'); f.secondary.setSelection(f.selection(1, 1, 1, 4));
  const second = f.secondary.getModel();
  await showResult(f, resultOf({ text: 'NEW' }), { target: f.secondaryTarget(), selection: true });
  f.split.focus('primary'); f.controller.reconcile();
  const applied = await f.controller.applyPreview();
  assert.equal(applied.applied, true); assert.equal(second.getValue(), 'NEWondary'); assert.equal(f.model.getValue(), 'primary');
  await second.undo(); assert.equal(second.getValue(), 'secondary');
});

test('same model disk reload invalidates, even if the reloaded body is identical', async t => {
  const f = scriptFixture(); t.after(f.dispose); await showResult(f);
  f.model.replaceFromDisk('old', 'LF');
  assert.equal(f.controller.getSnapshot().preview.valid, false); assert.equal((await f.controller.applyPreview()).applied, false);
});

test('closing target while starting cancels late native id and never opens a result', async t => {
  const start = deferred(); const f = scriptFixture({ platform: { startScript: () => start.promise } }); t.after(f.dispose);
  const run = f.run(); await flushScriptTasks(); f.session.remove('source');
  start.resolve({ runId: 'run-1', state: 'running' }); await flushScriptTasks();
  assert.deepEqual(f.cancelCalls, ['run-1']); assert.equal(f.controller.getSnapshot().busy, true);
  await f.complete(resultOf()); await run; assert.equal(f.controller.getSnapshot().preview, null);
  assert.equal(f.controller.getSnapshot().busy, false);
});

test('cancel before native start reply ignores even an already completed success', async t => {
  const start = deferred(); const f = scriptFixture({ platform: { startScript: () => start.promise } }); t.after(f.dispose);
  const run = f.run(); await flushScriptTasks(); f.controller.cancel();
  assert.equal(f.controller.getSnapshot().phase, 'stopping');
  start.resolve(completed(resultOf())); await run;
  assert.deepEqual(f.cancelCalls, ['run-1']); assert.equal(f.controller.getSnapshot().preview, null);
  assert.equal(f.controller.getSnapshot().notice.code, 'scriptCancelled'); assert.equal(f.controller.getSnapshot().busy, false);
});

test('cancel while locale is pending never launches a native child', async t => {
  const locale = deferred(); const f = scriptFixture({ platform: { getScriptDefaultLocale: () => locale.promise } }); t.after(f.dispose);
  const run = f.run(); f.controller.cancel(); locale.resolve('zh'); await run;
  assert.equal(f.requests.length, 0); assert.equal(f.controller.getSnapshot().busy, false);
});

test('native error and malformed completed result cannot claim applied success', async t => {
  const f = scriptFixture(); t.after(f.dispose);
  let run = f.run(); await flushScriptTasks(); await f.complete(null, { code: 'scriptTimeout', message: 'timeout' }); await run;
  assert.equal(f.controller.getSnapshot().error.code, 'scriptTimeout'); assert.equal(f.controller.getSnapshot().preview, null);
  run = f.run(); await flushScriptTasks(); await f.complete(resultOf({ shouldApplyText: 'true' })); await run;
  assert.equal(f.controller.getSnapshot().error.code, 'scriptInvalidResult'); assert.equal(f.model.getValue(), 'old');
});

test('actual JS execution errors retain draft debugging detail but quota errors stay localized', async t => {
  const f = scriptFixture(); t.after(f.dispose);
  for (const error of [{ code: 'scriptExecution', message: 'TypeError: ctx.text.missing is not a function' },
    { code: 'scriptLogBytesExceeded', message: 'internal English quota message' }]) {
    const run = f.run(); await flushScriptTasks(); await f.complete(null, error); await run;
    const displayed = f.controller.getSnapshot().error;
    assert.equal(displayed.code, error.code);
    assert.equal(displayed.detail, error.code === 'scriptExecution' ? error.message : undefined);
    assert.equal(f.controller.getSnapshot().preview, null); assert.equal(f.model.getValue(), 'old');
  }
});

test('readonly can run analysis or preview but cannot apply', async t => {
  const f = scriptFixture({ documents: [{ id: 'source', name: 'readonly.txt', text: 'old', readOnlyInEditor: true }] }); t.after(f.dispose);
  await showResult(f, resultOf({ summary: { title: 'report' } }));
  assert.ok(f.controller.getSnapshot().report); assert.ok(f.controller.getSnapshot().preview);
  assert.equal((await f.controller.applyPreview()).reason, 'editorUnavailable'); assert.equal(f.model.getValue(), 'old');
  assert.equal(f.session.autoSavePauseCount, 0);
});

test('apply keeps same model and one undo restores body, EOL and original dirty state', async t => {
  const f = scriptFixture({ documents: [{ id: 'source', name: 'eol.txt', text: 'old\nline', eol: 'LF' }] }); t.after(f.dispose);
  const model = f.model, before = model.getValue();
  await showResult(f, resultOf({ text: 'new\r\nline', diagnostics: [diagnosticOf()] }));
  const result = await f.controller.applyPreview();
  assert.equal(result.applied, true); assert.equal(f.model, model); assert.equal(model.getValue(), 'new\r\nline');
  assert.equal(f.entry.metadata.eol, 'CRLF'); assert.equal(f.entry.metadata.dirty, true); assert.equal(f.session.autoSavePauseCount, 0);
  assert.equal(f.controller.getSnapshot().preview, null); assert.equal(f.controller.getSnapshot().report.valid, false);
  await model.undo(); assert.equal(model.getValue(), before); assert.equal(f.entry.metadata.eol, 'LF'); assert.equal(f.entry.metadata.dirty, false);
  assert.equal(model.canUndo(), false);
});

test('apply refuses inflight saves, reads, rename and external blockers without changing undo', async t => {
  const f = scriptFixture(); t.after(f.dispose); await showResult(f);
  for (const [enable, disable] of [
    [() => { f.entry.metadata.saving = true; }, () => { f.entry.metadata.saving = false; }],
    [() => f.session.saves.set('source', Promise.resolve()), () => f.session.saves.delete('source')],
    [() => f.session.diskReads.add('source'), () => f.session.diskReads.delete('source')],
    [() => { f.session.fileRenamePending = Promise.resolve(); }, () => { f.session.fileRenamePending = null; }],
    [() => { f.state.blocked = true; }, () => { f.state.blocked = false; }],
  ]) {
    enable(); assert.equal((await f.controller.applyPreview()).reason, 'documentBusy'); disable();
    assert.equal(f.model.getValue(), 'old'); assert.equal(f.model.canUndo(), false); assert.equal(f.session.autoSavePauseCount, 0);
  }
  assert.equal((await f.controller.applyPreview()).applied, true);
});

test('autoSave sees pause during content publication and resumes after successful application', async t => {
  const f = scriptFixture(); t.after(f.dispose); await showResult(f);
  const coordinator = new AutoSaveCoordinator(f.session); const observations = [];
  const release = f.session.subscribe(() => {
    observations.push({ pause: f.session.autoSavePauseCount, deferred: coordinator.run() });
  }); t.after(release);
  const result = await f.controller.applyPreview(); assert.equal(result.applied, true);
  assert.ok(observations.length); assert.ok(observations.every(value => value.pause === 1));
  for (const observation of observations) assert.equal(await observation.deferred, true);
  assert.equal(f.session.autoSavePauseCount, 0); assert.equal(await coordinator.run(), false); coordinator.dispose();
});

test('reentrant change when applying starts is rejected and pause always returns to zero', async t => {
  const f = scriptFixture({ documents: [{ id: 'source', name: 'a.txt', text: 'old' }, { id: 'other', name: 'b.txt', text: 'other' }] }); t.after(f.dispose);
  await showResult(f);
  let changed = false;
  const release = f.controller.subscribe(() => {
    if (f.controller.getSnapshot().applying && !changed) { changed = true; f.session.activate('other'); }
  }); t.after(release);
  const result = await f.controller.applyPreview();
  assert.equal(result.applied, false); assert.equal(f.model.getValue(), 'old'); assert.equal(f.session.autoSavePauseCount, 0);
  assert.equal(f.controller.getSnapshot().busy, false);
});

test('roundtrip target change during applying publication permanently rejects that preview', async t => {
  const f = scriptFixture({ documents: [{ id: 'source', name: 'a.txt', text: 'old' }, { id: 'other', name: 'b.txt', text: 'other' }] }); t.after(f.dispose);
  await showResult(f);
  let changed = false;
  const release = f.controller.subscribe(() => {
    if (f.controller.getSnapshot().applying && !changed) {
      changed = true; f.session.activate('other'); f.session.activate('source');
    }
  }); t.after(release);
  assert.equal((await f.controller.applyPreview()).applied, false);
  assert.equal(f.controller.getSnapshot().preview.valid, false);
  assert.equal(f.model.getValue(), 'old'); assert.equal(f.session.autoSavePauseCount, 0);
});

test('failed edit never reports applied and always releases automatic-save pause', async t => {
  const f = scriptFixture(); t.after(f.dispose); await showResult(f);
  const original = f.model.replaceUndoable;
  f.model.replaceUndoable = () => { throw { code: 'editFailed' }; };
  const result = await f.controller.applyPreview(); f.model.replaceUndoable = original;
  assert.equal(result.applied, false); assert.equal(f.controller.getSnapshot().error.code, 'editFailed');
  assert.equal(f.model.getValue(), 'old'); assert.equal(f.session.autoSavePauseCount, 0);
  assert.equal(f.controller.getSnapshot().busy, false); assert.equal(f.controller.getSnapshot().applying, false);
});

test('editor model replaced during a run invalidates old input and releases native job only on completed', async t => {
  const f = scriptFixture({ documents: [{ id: 'source', name: 'a.txt', text: 'old' }, { id: 'other', name: 'b.txt', text: 'other' }] }); t.after(f.dispose);
  const run = f.run(); await flushScriptTasks();
  f.primary.setModel(f.session.getBuffer('other')); f.primary.setModel(f.model);
  assert.equal(f.controller.getSnapshot().phase, 'stopping'); assert.equal(f.controller.getSnapshot().busy, true);
  await f.complete(resultOf()); await run;
  assert.equal(f.controller.getSnapshot().preview, null); assert.equal(f.controller.getSnapshot().busy, false);
  assert.equal(f.model.getValue(), 'old');
});

test('diagnostic reveal uses original role, rejects foreign rows and refocus target changes', async t => {
  const f = scriptFixture({ documents: [{ id: 'source', name: 'a.txt', text: 'old' }, { id: 'other', name: 'b.txt', text: 'other' }] }); t.after(f.dispose);
  await showResult(f, resultOf({ mode: 'analyze', shouldApplyText: false, diagnostics: [diagnosticOf()] }));
  const row = f.controller.getSnapshot().report.result.diagnostics[0];
  assert.equal(f.controller.revealDiagnostic({ ...row }), false); assert.equal(f.controller.revealDiagnostic(row), true);
  assert.equal(f.primary.reveals.length, 1); assert.equal(f.secondary.reveals.length, 0);
  f.primary.onFocus = () => f.session.activate('other');
  assert.equal(f.controller.revealDiagnostic(row), false); assert.equal(f.primary.reveals.length, 1);
});

test('close surfaces never applies and releases model/editor subscriptions after both close', async t => {
  const f = scriptFixture(); t.after(f.dispose);
  await showResult(f, resultOf({ diagnostics: [diagnosticOf()] }));
  assert.equal(f.primary.subscriptionCount, 2);
  f.controller.closePreview(); assert.equal(f.model.getValue(), 'old'); assert.equal(f.primary.subscriptionCount, 2);
  f.controller.closeReport(); assert.equal(f.primary.subscriptionCount, 0); assert.equal(f.model.canUndo(), false);
});

test('disposed controller cancels pending child, suppresses report and releases all watches', async t => {
  const reports = []; const start = deferred();
  const f = scriptFixture({ onReport: report => reports.push(report), platform: { startScript: () => start.promise } }); t.after(f.dispose);
  const run = f.run(); await flushScriptTasks(); f.controller.dispose();
  assert.equal(f.primary.subscriptionCount, 0); assert.equal(f.session.listeners.has(f.controller.reconcile), false);
  start.resolve({ runId: 'run-1', state: 'running' }); await flushScriptTasks();
  assert.deepEqual(f.cancelCalls, ['run-1']); await f.complete(resultOf({ summary: { title: 'late' } })); await run;
  assert.equal(reports.length, 0); assert.equal(f.timers.size, 0); assert.equal(f.model.getValue(), 'old');
});
