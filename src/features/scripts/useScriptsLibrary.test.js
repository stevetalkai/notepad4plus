import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SCRIPT_ID, SCRIPT_PLUGINS } from './scriptCatalog.js';
import { workspaceScriptFixture } from './scriptWorkspacePreparationTestSupport.js';
import { libraryUser } from './scriptLibraryTestSupport.js';
import { completed, flushScriptTasks, resultOf } from './scriptTestSupport.js';

test('actual hook restores persisted selection/source and reflects native read-only library permission', async () => {
  const fixture = workspaceScriptFixture();
  try {
    fixture.libraryIO.state.plugins.push(libraryUser('user.script.mine', 'my persisted code', { name: 'app.script_draft' }));
    fixture.libraryIO.state.selectedId = 'user.script.mine'; fixture.libraryIO.state.writable = false;
    await fixture.ready();
    assert.equal(fixture.libraryIO.loads.length, 1);
    assert.equal(fixture.scripts.panel.selectedId, 'user.script.mine'); assert.equal(fixture.scripts.panel.source, 'my persisted code');
    assert.equal(fixture.scripts.panel.selectedPlugin.editable, true);
    assert.equal(fixture.scripts.panel.library.writable, false);
    fixture.scripts.actions.setSource('local only'); fixture.render();
    assert.equal(fixture.scripts.panel.source, 'local only'); assert.equal(fixture.scripts.panel.library.dirty, true);
    assert.equal(await fixture.scripts.actions.setEnabled(false), false);
    assert.equal(fixture.libraryIO.saves.length, 0);
  } finally { fixture.dispose(); }
});

test('actual run attempts pending source save but executes the retained memory code when saving fails', async () => {
  const fixture = workspaceScriptFixture();
  try {
    await fixture.ready(); fixture.libraryIO.controls.failSave = { code: 'scriptLibraryWrite' };
    const source = 'function run(ctx) { return ctx.text.toUpperCase(); }'; fixture.scripts.actions.setSource(source);
    fixture.reply(completed(resultOf({ text: 'UPPER' }))); await fixture.scripts.actions.runCurrent();
    fixture.render();
    assert.equal(fixture.requests.length, 1); assert.equal(fixture.requests[0].source, source);
    assert.equal(fixture.libraryIO.saves.length, 1); assert.equal(fixture.scripts.library.warning.code, 'scriptLibraryWrite');
    assert.equal(fixture.scripts.panel.source, source); assert.equal(fixture.scripts.library.dirty, true);
    assert.equal(fixture.model.getValue(), 'first\n    foo\nlast');
  } finally { fixture.dispose(); }
});

test('actual disabled script cannot run either a current-file or selection request', async () => {
  const fixture = workspaceScriptFixture();
  try {
    await fixture.ready(); assert.equal(await fixture.scripts.actions.setEnabled(false), true); fixture.render();
    fixture.primary.setSelection(fixture.selection(2, 5, 2, 8));
    await fixture.scripts.actions.runCurrent(); await fixture.scripts.actions.runSelection(fixture.primaryTarget());
    assert.equal(fixture.requests.length, 0); assert.equal(fixture.scripts.controller.getSnapshot().error.code, 'scriptDisabled');
    assert.equal(fixture.scripts.panel.selectedPlugin.isEnabled, false);
  } finally { fixture.dispose(); }
});

test('actual list row persists its choice then runs the focused secondary file', async () => {
  const fixture = workspaceScriptFixture();
  try {
    await fixture.ready();
    fixture.session.add({ id: 'secondary', name: 'second.txt', text: 'secondary body' });
    fixture.session.activate('source');
    fixture.split.open('secondary'); fixture.split.onFocus('secondary');
    fixture.scripts.actions.openList(); fixture.render(); assert.equal(fixture.scripts.list.open, true);
    fixture.scripts.actions.closeList();
    const id = SCRIPT_PLUGINS[1].id; fixture.reply(completed(resultOf({ text: 'primary replacement' })));
    await fixture.scripts.actions.runPlugin(id); fixture.render();
    assert.equal(fixture.scripts.panel.selectedId, id); assert.equal(fixture.libraryIO.state.selectedId, id);
    assert.equal(fixture.requests.length, 1); assert.equal(fixture.requests[0].context.text, 'secondary body');
    assert.equal(fixture.scripts.snapshot.preview.inputSnapshot.role, 'secondary');
    assert.equal(fixture.model.getValue(), 'first\n    foo\nlast');
    assert.equal(fixture.session.getBuffer('secondary').getValue(), 'secondary body');
  } finally { fixture.dispose(); }
});

test('a list row awaiting preference storage rejects a document changed away and back', async () => {
  const fixture = workspaceScriptFixture();
  try {
    await fixture.ready();
    fixture.session.add({ id: 'other', name: 'other.txt', text: 'other' });
    const wait = fixture.libraryIO.deferSave(), running = fixture.scripts.actions.runPlugin(SCRIPT_PLUGINS[1].id);
    await flushScriptTasks(); fixture.session.activate('other'); fixture.session.activate('source');
    wait.resolve(); await running;
    assert.equal(fixture.requests.length, 0); assert.equal(fixture.scripts.controller.getSnapshot().error.code, 'scriptInputChanged');
    assert.equal(fixture.model.getValue(), 'first\n    foo\nlast');
  } finally { fixture.dispose(); }
});

test('save form preserves a failed proposal and repeated clicks create only one acknowledged copy', async () => {
  const fixture = workspaceScriptFixture();
  try {
    await fixture.ready(); fixture.scripts.actions.openSaveCopy(); fixture.render();
    fixture.scripts.actions.setSaveName('Mine'); fixture.scripts.actions.setSaveSummary('Description'); fixture.render();
    const wait = fixture.libraryIO.deferSave(), saving = fixture.scripts.actions.confirmSaveCopy();
    await flushScriptTasks(); fixture.render();
    assert.equal(fixture.scripts.saveCopy.saving, true); assert.equal(fixture.scripts.saveCopy, fixture.scripts.panel.saveCopy);
    assert.equal(await fixture.scripts.actions.confirmSaveCopy(), false);
    fixture.scripts.actions.closeSaveCopy(); fixture.render(); assert.equal(fixture.scripts.saveCopy.open, true);
    wait.resolve(); const plugin = await saving; fixture.render();
    assert.equal(plugin.name, 'Mine'); assert.equal(fixture.scripts.saveCopy.open, false);
    assert.equal(fixture.scripts.panel.selectedId, plugin.id);
    assert.equal(fixture.libraryIO.state.plugins.filter(item => item.id.startsWith('user.script.')).length, 1);
    assert.equal(fixture.model.getValue(), 'first\n    foo\nlast');
  } finally { fixture.dispose(); }
});

test('selection-write partial leaves the form open and retry selects the already saved copy', async () => {
  const fixture = workspaceScriptFixture();
  try {
    await fixture.ready(); fixture.scripts.actions.openSaveCopy(); fixture.render();
    fixture.scripts.actions.setSaveName('Mine'); fixture.scripts.actions.setSaveSummary('Description'); fixture.render();
    fixture.libraryIO.controls.onSave = (request, commit) => commit(request, { partial: true });
    assert.equal(await fixture.scripts.actions.confirmSaveCopy(), false); fixture.render();
    const id = fixture.scripts.saveCopy.createdId;
    assert.ok(id); assert.equal(fixture.scripts.saveCopy.open, true); assert.equal(fixture.scripts.saveCopy.error.code, 'scriptLibrarySelectionWrite');
    assert.equal(fixture.scripts.panel.selectedId, DEFAULT_SCRIPT_ID);
    fixture.scripts.actions.setSaveName('Unpermitted rename'); fixture.render(); assert.equal(fixture.scripts.saveCopy.name, 'Mine');
    fixture.libraryIO.controls.onSave = null;
    await fixture.scripts.actions.confirmSaveCopy(); fixture.render();
    assert.equal(fixture.scripts.saveCopy.open, false); assert.equal(fixture.scripts.panel.selectedId, id);
    assert.equal(fixture.libraryIO.state.plugins.filter(item => item.id === id).length, 1);
    assert.equal(fixture.libraryIO.state.plugins.length, SCRIPT_PLUGINS.length + 1);
  } finally { fixture.dispose(); }
});

test('an uncertain committed copy retries directly in its modal, reloads, and never duplicates its proposal ID', async () => {
  const fixture = workspaceScriptFixture();
  try {
    await fixture.ready(); fixture.scripts.actions.openSaveCopy(); fixture.render(); fixture.scripts.actions.setSaveName('Uncertain'); fixture.render();
    fixture.libraryIO.controls.onSave = (request, commit) => { commit(request); throw { code: 'scriptLibraryWrite' }; };
    assert.equal(await fixture.scripts.actions.confirmSaveCopy(), false); fixture.render();
    const id = fixture.scripts.saveCopy.proposalId;
    assert.ok(id); assert.equal(fixture.scripts.saveCopy.createdId, null); assert.equal(fixture.scripts.saveCopy.open, true);
    fixture.libraryIO.controls.onSave = null;
    const plugin = await fixture.scripts.actions.confirmSaveCopy(); fixture.render();
    assert.equal(plugin.id, id); assert.equal(fixture.scripts.panel.selectedId, id);
    assert.equal(fixture.libraryIO.loads.length, 2);
    assert.equal(fixture.libraryIO.state.plugins.length, SCRIPT_PLUGINS.length + 1);
  } finally { fixture.dispose(); }
});

test('editing while copying preserves newer code in the original script and closing the panel flushes it', async () => {
  const fixture = workspaceScriptFixture();
  try {
    await fixture.ready(); fixture.scripts.actions.openSaveCopy(); fixture.render(); fixture.scripts.actions.setSaveName('snapshot'); fixture.render();
    const original = fixture.scripts.panel.source, wait = fixture.libraryIO.deferSave();
    const saving = fixture.scripts.actions.confirmSaveCopy(); await flushScriptTasks();
    fixture.scripts.actions.setSource('later code'); wait.resolve(); const copied = await saving; fixture.render();
    assert.equal(copied.source, original); assert.equal(fixture.scripts.library.dirty, true);
    fixture.scripts.actions.closePanel(); await fixture.scripts.actions.flushLibrary(); fixture.render();
    assert.equal(fixture.libraryIO.state.plugins.find(item => item.id === DEFAULT_SCRIPT_ID).source, 'later code');
    assert.equal(fixture.libraryIO.state.plugins.find(item => item.id === copied.id).source, original);
    assert.equal(fixture.scripts.library.dirty, false);
  } finally { fixture.dispose(); }
});

test('loaded user name is report text rather than a translation key and applying still uses one undo', async () => {
  const fixture = workspaceScriptFixture();
  try {
    fixture.libraryIO.state.plugins.push(libraryUser('user.script.mine', 'code', { name: 'app.script_draft' }));
    fixture.libraryIO.state.selectedId = 'user.script.mine'; await fixture.ready();
    fixture.reply(completed(resultOf({ text: 'modified', logs: ['log'] }))); await fixture.scripts.actions.runCurrent();
    assert.equal(fixture.scripts.controller.getSnapshot().report.scriptName, 'app.script_draft');
    assert.equal((await fixture.scripts.actions.applyPreview()).applied, true); fixture.model.undo();
    assert.equal(fixture.model.getValue(), 'first\n    foo\nlast');
  } finally { fixture.dispose(); }
});
