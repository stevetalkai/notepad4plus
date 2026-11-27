import test from 'node:test';
import assert from 'node:assert/strict';
import { workspaceScriptFixture } from './scriptWorkspacePreparationTestSupport.js';
import { completed, flushScriptTasks, resultOf } from './scriptTestSupport.js';

const chooseDemo = async f => {
  await f.ready(); await f.scripts.actions.selectScript('builtin.trim-trailing-whitespace'); f.render();
};

test('actual root opens a disabled built-in sample once while preserving its ordinary report and document', async () => {
  const f = workspaceScriptFixture();
  try {
    await chooseDemo(f); await f.scripts.actions.setEnabled(false); f.render();
    assert.equal(f.scripts.panel.canOpenDemo, true);
    const report = { result: { logs: ['ordinary'] } }; f.scripts.controller.publish({ report });
    const running = f.scripts.actions.openDemo(); await flushScriptTasks(); f.render();
    assert.equal(f.scripts.demo.snapshot.open, true); assert.equal(f.requests.length, 1);
    assert.equal(f.scripts.panel.demoProtected, true); assert.equal(f.scripts.panel.canOpenDemo, false);
    assert.notEqual(f.requests[0].context.text, f.model.getValue());
    f.reply(completed(resultOf({ text: 'demo output' }))); await running; f.render();
    assert.equal(f.scripts.demo.snapshot.result.outputText, 'demo output');
    assert.equal(f.scripts.controller.getSnapshot().report, report);
    assert.equal(f.model.getValue(), 'first\n    foo\nlast');
    assert.equal(f.scripts.controller.getSnapshot().preview, null);
    assert.equal(f.scripts.demo.controller.protected(), true);
  } finally { f.dispose(); }
});

test('actual opening of a demo closes annotations and search before executing its own sample', async () => {
  const f = workspaceScriptFixture();
  try {
    await chooseDemo(f); f.flags.annotationPanel = {}; f.render();
    f.reply(completed(resultOf())); await f.scripts.actions.openDemo();
    assert.equal(f.flags.annotationPanel, null); assert.equal(f.calls.closeAnnotations, 1);
    assert.equal(f.calls.closeSearch, 1); assert.deepEqual(f.calls.modes, ['normal']);
  } finally { f.dispose(); }
});

for (const condition of ['dialog', 'comparison', 'actionBusy', 'restoring', 'executing', 'historyOpen', 'historyRestoring', 'fileRename']) {
  test(`actual root cannot start a demonstration during ${condition}`, async () => {
    const f = workspaceScriptFixture();
    try {
      await chooseDemo(f);
      if (condition === 'fileRename') f.session.fileRenamePending = {};
      else f.flags[condition] = ['dialog', 'comparison'].includes(condition) ? {} : true;
      f.render(); await f.scripts.actions.openDemo();
      assert.equal(f.requests.length, 0); assert.equal(f.scripts.demo.controller.getSnapshot().open, false);
    } finally { f.dispose(); }
  });
}

test('every actual script/library/file entry is protected synchronously while a demo owns its slot', async () => {
  const f = workspaceScriptFixture();
  try {
    await chooseDemo(f); const running = f.scripts.actions.openDemo(); await flushScriptTasks();
    // No render yet: handlers must consult the live controller, not old props.
    await f.scripts.actions.runCurrent(); await f.scripts.actions.runPlugin('builtin.to-uppercase');
    await f.scripts.actions.runSelection(f.primaryTarget()); await f.scripts.actions.runShortcut(1);
    await f.scripts.actions.setEnabled(false); await f.scripts.actions.setPinned(true);
    await f.scripts.actions.selectScript('builtin.to-uppercase'); f.scripts.actions.openSaveCopy();
    await f.scripts.actions.pickPackage(); await f.scripts.actions.exportPackage();
    await f.scripts.actions.requestPinnedRun('builtin.trim-trailing-whitespace');
    for (const id of ['new', 'save', 'save-as', 'paste', 'cut', 'undo', 'find', 'replace', 'settings', 'quit', 'activate-tab',
      'split-open', 'close-tabs', 'script-slot-1', 'workspace-rename', 'workspace-trash', 'workspace-file']) await f.action(id);
    assert.equal(f.requests.length, 1); assert.equal(f.session.entries.size, 1);
    assert.equal(f.scripts.libraryStore.selected().id, 'builtin.trim-trailing-whitespace');
    assert.equal(f.scripts.libraryStore.selected().isEnabled, true);
    f.render(); assert.equal(f.scripts.saveCopy.open, false); assert.equal(f.scripts.packages.open, false);
    assert.equal(f.scripts.pinnedRun.open, false); assert.equal(f.scripts.list.busy, true);
    assert.equal(f.model.getValue(), 'first\n    foo\nlast');
    f.reply(completed(resultOf())); await running;
  } finally { f.dispose(); }
});

test('native Close dismisses the demo, waits for its real completion, then allows a second demonstration', async () => {
  const f = workspaceScriptFixture();
  try {
    await chooseDemo(f); const running = f.scripts.actions.openDemo(); await flushScriptTasks();
    await f.action('close'); assert.equal(f.scripts.demo.controller.getSnapshot().open, false);
    assert.equal(f.scripts.demo.controller.protected(), true); assert.equal(f.scripts.actions.openDemo(), null);
    await f.action('new'); assert.equal(f.session.entries.size, 1);
    f.reply(completed(resultOf())); await running; f.render();
    assert.equal(f.scripts.demo.controller.protected(), false); assert.equal(f.scripts.panel.canOpenDemo, true);
    const second = f.scripts.actions.openDemo(); f.reply(completed(resultOf())); await second;
    assert.equal(f.requests.length, 2); assert.equal(f.model.getValue(), 'first\n    foo\nlast');
  } finally { f.dispose(); }
});

test('actual sample action activates a new primary tab, leaves the secondary file intact, and closes the demo', async () => {
  const f = workspaceScriptFixture();
  try {
    await chooseDemo(f);
    f.session.add({ id: 'secondary', name: 'secondary.txt', text: 'secondary original' });
    f.session.activate('source'); f.split.open('secondary'); f.split.onFocus('secondary'); f.render();
    f.reply(completed(resultOf())); await f.scripts.actions.openDemo(); f.render();
    const scenario = f.scripts.demo.snapshot.scenario, id = await f.scripts.demo.actions.openSample(); f.render();
    assert.equal(f.session.activeId, id); assert.equal(f.session.getBuffer(id).getValue(), scenario.inputText);
    assert.equal(f.session.getBuffer('source').getValue(), 'first\n    foo\nlast');
    assert.equal(f.session.getBuffer('secondary').getValue(), 'secondary original');
    assert.equal(f.split.getSnapshot().focusedRole, 'primary'); assert.equal(f.scripts.demo.snapshot.open, false);
  } finally { f.dispose(); }
});
