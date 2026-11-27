import test from 'node:test';
import assert from 'node:assert/strict';
import { demoFixture, demoPlugin } from './scriptDemoTestSupport.js';
import { completed, deferred, flushScriptTasks, resultOf, diagnosticOf } from './scriptTestSupport.js';
import { DEFAULT_SCRIPT_ID } from './scriptCatalog.js';

test('opening auto-runs the frozen original sample once and leaves the document and ordinary report intact', async () => {
  const f = demoFixture();
  try {
    const report = { result: { logs: ['ordinary'] } }; f.ordinary.publish({ report });
    const revision = f.entry.metadata.revision, version = f.model.getAlternativeVersionId();
    const running = f.open(); await flushScriptTasks();
    assert.equal(f.requests.length, 1);
    const context = f.requests[0].context, scenario = f.controller.getSnapshot().scenario;
    assert.equal(context.text, scenario.inputText); assert.notEqual(context.text, f.model.getValue());
    assert.equal(context.fileName, scenario.fileName); assert.equal(context.selection, '');
    assert.deepEqual(context.cursor, { line: 1, column: 1 }); assert.deepEqual(context.params, {});
    assert.equal(f.requests[0].source, demoPlugin().source); assert.equal(f.requests[0].defaultLocale, 'sv');
    assert.equal(await f.controller.run(), null); assert.equal(f.open(), null);
    await f.complete(resultOf({ text: 'changed sample', logs: ['demo'] })); await running;
    assert.equal(f.controller.getSnapshot().result.outputText, 'changed sample');
    assert.equal(f.controller.getSnapshot().detailTab, 'diff');
    assert.equal(f.ordinary.getSnapshot().report, report); assert.equal(f.ordinary.getSnapshot().preview, null);
    assert.equal(f.model.getValue(), 'old'); assert.equal(f.entry.metadata.revision, revision);
    assert.equal(f.model.getAlternativeVersionId(), version); assert.equal(f.entry.metadata.dirty, false);
  } finally { f.dispose(); }
});

for (const id of ['builtin.normalize-eol', 'builtin.remove-utf8-bom', 'builtin.xiaohongshu-copy-cleanup', 'builtin.unicode-unescape']) {
  test(`demo context preserves exact original special characters and EOL: ${id}`, async () => {
    const f = demoFixture();
    try {
      const running = f.open(demoPlugin(id)); await flushScriptTasks();
      const scenario = f.controller.getSnapshot().scenario;
      assert.equal(f.requests[0].context.text, scenario.inputText);
      assert.equal(f.requests[0].context.eol, scenario.inputText.includes('\r\n') ? '\r\n' : '\n');
      await f.complete(resultOf({ text: scenario.inputText })); await running;
      assert.equal(f.controller.getSnapshot().result.diffSummary.hasChanges, false);
    } finally { f.dispose(); }
  });
}

test('a disabled built-in can demonstrate but draft, user, or blocked entries cannot open', async () => {
  const f = demoFixture();
  try {
    assert.equal(f.open({ id: DEFAULT_SCRIPT_ID, kind: 'user' }), null);
    assert.equal(f.open({ ...demoPlugin(), kind: 'draft' }), null);
    f.state.blocked = true; assert.equal(f.open(), null); f.state.blocked = false;
    const running = f.open({ ...demoPlugin(), isEnabled: false });
    await f.complete(); await running; assert.equal(f.requests.length, 1);
  } finally { f.dispose(); }
});

test('analyze-only returned text is compared and an unchanged report selects the report tab', async () => {
  const f = demoFixture();
  try {
    const running = f.open();
    await f.complete(resultOf({ mode: 'analyze', shouldApplyText: false, text: 'different', summary: { title: 'Analysis' } }));
    await running; assert.equal(f.controller.getSnapshot().result.diffSummary.hasChanges, true);
    const rerun = f.controller.run();
    await f.complete(resultOf({ mode: 'analyze', shouldApplyText: false, text: f.controller.getSnapshot().scenario.inputText,
      summary: { title: 'Analysis' }, diagnostics: [diagnosticOf()] }));
    await rerun; assert.equal(f.controller.getSnapshot().detailTab, 'report');
    assert.equal(f.model.getValue(), 'old'); assert.equal(f.controller.getSnapshot().result.executionResult.diagnostics[0].line, 1);
  } finally { f.dispose(); }
});

test('rerun retains previous selectable output and immutable source, resets detail choice only on completion', async () => {
  const f = demoFixture();
  try {
    const plugin = { ...demoPlugin() }, first = f.open(plugin);
    await f.complete(resultOf({ text: 'first output' })); await first;
    const prior = f.controller.getSnapshot().result; plugin.source = 'later source';
    const rerun = f.controller.run(); await flushScriptTasks();
    assert.equal(f.controller.getSnapshot().result, prior);
    f.controller.selectDetail('report'); assert.equal(f.controller.getSnapshot().detailTab, 'report');
    assert.equal(f.requests[1].source, demoPlugin().source);
    await f.complete(resultOf({ text: 'second output' })); await rerun;
    assert.equal(f.controller.getSnapshot().detailTab, 'diff');
  } finally { f.dispose(); }
});

test('explicit failure status is a result with its report, while execution errors clear output', async () => {
  const f = demoFixture();
  try {
    const running = f.open();
    await f.complete(resultOf({ status: 'failure', text: '', summary: { title: 'Failure report' } })); await running;
    assert.equal(f.controller.getSnapshot().result.error, null);
    const rerun = f.controller.run(); await f.complete(null, { code: 'scriptExecution', message: 'generated error' }); await rerun;
    assert.equal(f.controller.getSnapshot().result.error.code, 'scriptExecution');
    assert.equal(f.controller.getSnapshot().result.error.detail, 'generated error');
    assert.equal(f.controller.getSnapshot().result.outputText, '');
  } finally { f.dispose(); }
});

test('closing before locale resolves never starts a native child and ignores the late response', async () => {
  const locale = deferred(), f = demoFixture({ platform: { getScriptDefaultLocale: () => locale.promise } });
  try {
    const running = f.open(); assert.equal(f.controller.close(), true);
    assert.equal(f.controller.getSnapshot().open, false); assert.equal(f.controller.protected(), true);
    locale.resolve('en'); await running;
    assert.equal(f.requests.length, 0); assert.equal(f.controller.protected(), false);
    assert.equal(f.controller.getSnapshot().result, null);
  } finally { f.dispose(); }
});

test('closing during execution holds protection until native completed and cannot display a late result', async () => {
  const f = demoFixture();
  try {
    const running = f.open(); await flushScriptTasks(); f.controller.close(); await flushScriptTasks();
    assert.equal(f.controller.getSnapshot().open, false); assert.equal(f.controller.protected(), true);
    assert.equal(f.open(), null); assert.equal(await f.controller.openSample(), false);
    assert.deepEqual(f.cancelCalls, ['run-1']);
    f.reply({ runId: 'run-1', state: 'stopping' }); await f.tick();
    assert.equal(f.controller.protected(), true);
    await f.complete(resultOf({ text: 'late output' })); await running;
    assert.equal(f.controller.protected(), false); assert.equal(f.controller.getSnapshot().result, null);
    assert.equal(f.timers.size, 0);
  } finally { f.dispose(); }
});

test('closing terminates a pending diff and retains protection until its promise settles', async () => {
  const diff = deferred(); let cancelCalls = 0;
  const f = demoFixture({ diffClient: { compute: () => diff.promise, cancel() { cancelCalls++; diff.reject({ code: 'scriptCancelled' }); }, dispose() {} } });
  try {
    const running = f.open(); await f.complete(); await flushScriptTasks();
    assert.equal(f.controller.getSnapshot().busy, true); f.controller.close(); await running;
    assert.equal(cancelCalls, 1); assert.equal(f.controller.protected(), false);
    assert.equal(f.controller.getSnapshot().result, null);
  } finally { f.dispose(); }
});

test('opening a sample adds an independent unfiled tab and preserves the original text, undo and report', async () => {
  const opened = [], f = demoFixture({ onSampleOpened: id => opened.push(id) });
  try {
    const running = f.open(); await f.complete(); await running;
    const scenario = f.controller.getSnapshot().scenario;
    const id = await f.controller.openSample();
    assert.equal(typeof id, 'string'); assert.deepEqual(opened, [id]);
    assert.equal(f.session.activeId, id); assert.equal(f.session.entries.size, 2);
    const entry = f.session.entries.get(id);
    assert.equal(entry.metadata.name, scenario.fileName); assert.equal(entry.metadata.path, null);
    assert.equal(entry.buffer.getValue(), scenario.inputText); assert.equal(entry.metadata.dirty, false);
    assert.equal(f.controller.getSnapshot().open, false); assert.equal(f.model.getValue(), 'old');
    assert.equal(f.controller.getSnapshot().notice.params.name, scenario.fileName);
    assert.equal(await f.controller.openSample(), false);
  } finally { f.dispose(); }
});

test('opening a sample respects the existing tab limit and keeps its dialog usable on failure', async () => {
  const f = demoFixture();
  try {
    for (let index = 1; index < 100; index++) f.session.newDocument();
    for (const { metadata } of f.session.entries.values()) metadata.pinned = true;
    const running = f.open(); await f.complete(); await running;
    assert.equal(await f.controller.openSample(), false); assert.equal(f.session.entries.size, 100);
    assert.equal(f.controller.getSnapshot().error.code, 'tabLimit');
    assert.equal(f.controller.getSnapshot().open, true); assert.equal(f.controller.getSnapshot().openingSample, false);
  } finally { f.dispose(); }
});

test('a sample action captured before an external operation is blocked until that operation finishes', async () => {
  const f = demoFixture();
  try {
    const running = f.open(); await f.complete(); await running;
    f.state.blocked = true; assert.equal(await f.controller.openSample(), false);
    assert.equal(f.session.entries.size, 1); assert.equal(f.controller.getSnapshot().open, true);
    f.state.blocked = false; assert.equal(typeof await f.controller.openSample(), 'string');
  } finally { f.dispose(); }
});

test('copy writes exact original or output only on request, including empty output', async () => {
  const writes = [], f = demoFixture({ platform: { async writeClipboardText(payload) { writes.push(payload); } } });
  try {
    const running = f.open(demoPlugin('builtin.normalize-eol'));
    await f.complete(resultOf({ text: '' })); await running;
    assert.equal(writes.length, 0);
    await f.controller.copyOriginal(); await f.controller.copyOutput();
    assert.deepEqual(writes, [{ text: f.controller.getSnapshot().scenario.inputText, columnBlockLineCount: null },
      { text: '', columnBlockLineCount: null }]);
    f.controller.close(); assert.equal(await f.controller.copyOriginal(), false);
  } finally { f.dispose(); }
});

test('clipboard failure after closing an earlier demo cannot appear in a new demo', async () => {
  const write = deferred(), f = demoFixture({ platform: { writeClipboardText: () => write.promise } });
  try {
    const first = f.open(); await f.complete(); await first;
    const copying = f.controller.copyOriginal(); f.controller.close();
    const second = f.open(demoPlugin('builtin.to-uppercase')); await f.complete(); await second;
    write.reject({ code: 'clipboardWrite' }); assert.equal(await copying, false);
    assert.equal(f.controller.getSnapshot().error, null);
  } finally { f.dispose(); }
});

test('dispose cancels its native job and drains silently to completed with no remaining timer', async () => {
  const f = demoFixture();
  try {
    const running = f.open(); await flushScriptTasks(); const before = f.controller.getSnapshot();
    f.controller.dispose(); await flushScriptTasks(); assert.deepEqual(f.cancelCalls, ['run-1']);
    await f.complete(); await running;
    assert.equal(f.controller.getSnapshot(), before); assert.equal(f.timers.size, 0);
  } finally { f.dispose(); }
});
