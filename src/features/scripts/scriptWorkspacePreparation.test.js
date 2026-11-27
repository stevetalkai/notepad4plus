import assert from 'node:assert/strict';
import test from 'node:test';
import { workspaceScriptFixture } from './scriptWorkspacePreparationTestSupport.js';
import { completed, deferred, diagnosticOf, flushScriptTasks, resultOf } from './scriptTestSupport.js';
import { prepareScriptWorkspaceRun, updateScriptWorkspaceRuntime } from './scriptWorkspacePreparation.js';

test('closing annotations removes only the calculation annotation guard and preserves the mutation guard', () => {
  const runtime = { current: {} }, calls = [];
  updateScriptWorkspaceRuntime(runtime, true, true, false);
  assert.equal(runtime.current.blocked, true); assert.equal(runtime.current.runBlocked, true);
  prepareScriptWorkspaceRun({ runtime, annotations: { close: () => calls.push('annotations') },
    search: { controller: { closePanel: () => calls.push('search') } }, focus: { select: mode => calls.push(mode) } });
  assert.equal(runtime.current.blocked, true); assert.equal(runtime.current.runBlocked, false);
  assert.deepEqual(calls, ['annotations', 'search', 'normal']);
});

for (const surface of ['annotationPanel', 'annotationMenu']) {
  test(`actual current-file entry starts on its first click after closing ${surface}`, async () => {
    const fixture = workspaceScriptFixture(); await fixture.ready();
    try {
      fixture.flags[surface] = { type: 'bookmarks' }; fixture.render();
      assert.equal(fixture.runtime.current.blocked, true);
      fixture.reply(completed(resultOf({ text: fixture.model.getValue(), shouldApplyText: false, mode: 'analyze' })));
      await fixture.scripts.actions.runCurrent();
      assert.equal(fixture.requests.length, 1);
      assert.equal(fixture.requests[0].context.text, fixture.model.getValue());
      assert.equal(fixture.flags[surface], null);
      assert.equal(fixture.scripts.controller.getSnapshot().notice.code, 'scriptAnalysisCompleted');
      assert.equal(fixture.calls.closeAnnotations, 1);
    } finally { fixture.dispose(); }
  });
}

test('actual selected-text action closes the annotation menu and captures the clicked editor selection', async () => {
  const fixture = workspaceScriptFixture(); await fixture.ready();
  try {
    fixture.flags.annotationMenu = { type: 'marker' }; fixture.render();
    fixture.primary.setSelection(fixture.selection(2, 5, 2, 8));
    fixture.reply(completed(resultOf({ text: 'FOO' })));
    await fixture.action('script-selection', 'source', { editorRole: 'primary' });
    assert.equal(fixture.requests.length, 1);
    assert.equal(fixture.requests[0].context.text, 'foo');
    assert.equal(fixture.scripts.controller.getSnapshot().preview.modified, 'first\n    FOO\nlast');
    assert.equal(fixture.model.getValue(), 'first\n    foo\nlast');
  } finally { fixture.dispose(); }
});

for (const condition of ['dialog', 'comparison', 'actionBusy', 'restoring', 'executing', 'historyOpen', 'historyRestoring', 'fileRename', 'batchApplying']) {
  test(`closing annotations cannot bypass ${condition}`, async () => {
    const fixture = workspaceScriptFixture(); await fixture.ready();
    try {
      fixture.flags.annotationPanel = { type: 'bookmarks' };
      if (condition === 'fileRename') fixture.session.fileRenamePending = { documentId: 'source' };
      else fixture.flags[condition] = ['dialog', 'comparison'].includes(condition) ? {} : true;
      fixture.render();
      await fixture.scripts.actions.runCurrent();
      assert.equal(fixture.requests.length, 0);
      assert.equal(fixture.runtime.current.blocked, true);
      assert.equal(fixture.model.getValue(), 'first\n    foo\nlast');
    } finally { fixture.dispose(); }
  });
}

test('batch execution permits frozen ordinary calculations and report copy while Apply and manual saves remain protected', async () => {
  const fixture = workspaceScriptFixture(); await fixture.ready();
  const hold = deferred(), saves = [], copies = [];
  const operation = fixture.session.runWorkspaceReplace(() => hold.promise);
  fixture.session.platform.saveDocument = async request => { saves.push(request); return { ...request, version: null }; };
  fixture.session.platform.writeClipboardText = async request => { copies.push(request.text); };
  let saving;
  try {
    fixture.flags.batchExecuting = true; fixture.flags.batchFileOperation = fixture.session.fileRenamePending;
    fixture.flags.annotationPanel = { type: 'bookmarks' }; fixture.render();
    saving = fixture.session.save('source');
    fixture.reply(completed(resultOf({ text: 'modified', summary: { title: 'ordinary report' }, copyText: 'copy-$&-中文🙂',
      diagnostics: [diagnosticOf({ line: 2, startColumn: 5, endColumn: 8 })] })));
    await fixture.scripts.actions.runCurrent();
    assert.equal(fixture.requests.length, 1); assert.equal(fixture.requests[0].context.text, 'first\n    foo\nlast');
    assert.equal(fixture.flags.annotationPanel, null);
    assert.equal(fixture.runtime.current.runBlocked, false); assert.equal(fixture.runtime.current.blocked, true);
    const state = fixture.scripts.controller.getSnapshot();
    assert.equal(state.report.result.summary.title, 'ordinary report'); assert.equal(state.preview.modified, 'modified');
    assert.equal(await fixture.scripts.actions.copyText(), true); assert.deepEqual(copies, ['copy-$&-中文🙂']);
    assert.equal(fixture.scripts.actions.revealDiagnostic(state.report.result.diagnostics[0]), false);
    assert.equal((await fixture.scripts.actions.applyPreview()).reason, 'documentBusy');
    assert.equal(fixture.model.getValue(), 'first\n    foo\nlast'); assert.equal(saves.length, 0);
    assert.equal(fixture.session.autoSavePauseCount, 1);
    hold.resolve(); await operation; await saving;
    fixture.flags.batchExecuting = false; fixture.flags.batchFileOperation = null; fixture.render();
    assert.equal(saves.length, 1); assert.equal(saves[0].text, 'first\n    foo\nlast');
    assert.equal((await fixture.scripts.actions.applyPreview()).applied, true); assert.equal(fixture.model.getValue(), 'modified');
  } finally {
    hold.resolve(); await operation; await saving; fixture.dispose();
  }
});

for (const condition of ['batchApplying', 'batchExecuting']) test(`workspace close cancels ${condition} before React renders its busy state`, async () => {
  const fixture = workspaceScriptFixture(); await fixture.ready();
  try {
    fixture.flags[condition] = true;
    await fixture.action('close-workspace');
    assert.equal(fixture.calls.batchCloseCancels, 1);
    assert.equal(fixture.model.getValue(), 'first\n    foo\nlast');
  } finally { fixture.dispose(); }
});

test('a late report retains newly opened bookmarks and cannot apply or locate until they close', async () => {
  const fixture = workspaceScriptFixture(); await fixture.ready();
  try {
    fixture.flags.annotationPanel = { type: 'marker' }; fixture.render();
    const running = fixture.scripts.actions.runCurrent();
    await flushScriptTasks();
    assert.equal(fixture.requests.length, 1);
    fixture.flags.annotationPanel = { type: 'bookmarks' }; fixture.render();
    const closeCalls = fixture.calls.closeAnnotations;
    fixture.reply(completed(resultOf({ text: 'modified', diagnostics: [diagnosticOf({ line: 2, startColumn: 5, endColumn: 8 })] })));
    await running;
    assert.equal(fixture.flags.annotationPanel.type, 'bookmarks');
    assert.equal(fixture.calls.closeAnnotations, closeCalls);
    assert.equal(fixture.runtime.current.blocked, true);
    const diagnostic = fixture.scripts.controller.getSnapshot().report.result.diagnostics[0];
    assert.equal(fixture.scripts.actions.revealDiagnostic(diagnostic), false);
    assert.equal(fixture.primary.reveals.length, 0);
    assert.equal((await fixture.scripts.actions.applyPreview()).reason, 'documentBusy');
    assert.equal(fixture.model.getValue(), 'first\n    foo\nlast');
    fixture.flags.annotationPanel = null; fixture.render();
    assert.equal(fixture.scripts.actions.revealDiagnostic(diagnostic), true);
    assert.equal((await fixture.scripts.actions.applyPreview()).applied, true);
    assert.equal(fixture.model.getValue(), 'modified');
    fixture.model.undo();
    assert.equal(fixture.model.getValue(), 'first\n    foo\nlast');
  } finally { fixture.dispose(); }
});

for (const condition of ['saving', 'saves', 'diskReads', 'readOnlyInEditor']) {
  test(`run preparation does not bypass ${condition} when applying an existing preview`, async () => {
    const fixture = workspaceScriptFixture(); await fixture.ready();
    try {
      fixture.flags.annotationMenu = {}; fixture.render();
      fixture.reply(completed(resultOf({ text: 'modified' })));
      await fixture.scripts.actions.runCurrent();
      if (condition === 'saving' || condition === 'readOnlyInEditor') fixture.entry.metadata[condition] = true;
      else if (condition === 'saves') fixture.session.saves.set('source', Promise.resolve());
      else fixture.session.diskReads.add('source');
      const result = await fixture.scripts.actions.applyPreview();
      assert.equal(result.applied, false);
      assert.equal(result.reason, condition === 'readOnlyInEditor' ? 'editorUnavailable' : 'documentBusy');
      assert.equal(fixture.model.getValue(), 'first\n    foo\nlast');
    } finally { fixture.dispose(); }
  });
}
