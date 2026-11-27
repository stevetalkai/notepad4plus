import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SCRIPT_ID, SCRIPT_PLUGINS } from './scriptCatalog.js';
import { workspaceScriptFixture } from './scriptWorkspacePreparationTestSupport.js';
import { scriptPackage } from './scriptPackageTestSupport.js';
import { completed, deferred, flushScriptTasks, resultOf } from './scriptTestSupport.js';

test('actual hook imports only after confirmation, selects saved source, opens panel, and leaves body untouched', async () => {
  const f = workspaceScriptFixture();
  try {
    await f.ready(); let picked = null;
    f.session.platform.pickScriptPackage = async request => { picked = request; return scriptPackage({ source: 'package source' }); };
    assert.equal(await f.scripts.actions.pickPackage(), true); f.render();
    assert.equal(picked.locale, 'en'); assert.equal(f.scripts.packages.open, true);
    assert.equal(f.scripts.packages, f.scripts.panel.packages); assert.equal(f.scripts.packages, f.scripts.snapshot.packages);
    assert.equal(f.libraryIO.saves.length, 0); assert.equal(f.requests.length, 0);
    const plugin = await f.scripts.actions.confirmPackage(); f.render();
    assert.equal(f.scripts.panel.open, true); assert.equal(f.scripts.panel.selectedId, plugin.id);
    assert.equal(f.scripts.panel.source, 'package source'); assert.equal(f.scripts.packages.open, false);
    assert.equal(f.requests.length, 0); assert.equal(f.model.getValue(), 'first\n    foo\nlast');
    assert.deepEqual(f.calls.packageCompletions, [{ kind: 'import', name: 'Imported' }]);
  } finally { f.dispose(); }
});

test('actual pending picker blocks editing, selection, run, enable, copy, and other package actions without fake script busy', async () => {
  const f = workspaceScriptFixture();
  try {
    await f.ready(); const wait = deferred(); let picks = 0;
    f.session.platform.pickScriptPackage = () => { picks++; return wait.promise; };
    const original = f.scripts.panel.source, picking = f.scripts.actions.pickPackage(); f.render();
    assert.equal(f.scripts.packages.busy, true); assert.equal(f.scripts.snapshot.busy, false);
    assert.equal(f.scripts.panel.busy, false); assert.equal(f.scripts.list.busy, true);
    f.scripts.actions.setSource('forbidden'); assert.equal(await f.scripts.actions.selectScript(SCRIPT_PLUGINS[1].id), false);
    assert.equal(await f.scripts.actions.setEnabled(false), false); assert.equal(await f.scripts.actions.runCurrent(), null);
    assert.equal(await f.scripts.actions.runPlugin(SCRIPT_PLUGINS[1].id), null);
    f.scripts.actions.openSaveCopy(); assert.equal(await f.scripts.actions.saveCopy({ name: 'no', summary: '' }), false);
    assert.equal(await f.scripts.actions.pickPackage(), false); assert.equal(await f.scripts.actions.exportPackage(), false);
    assert.equal(f.scripts.actions.closePackage(), false); f.render();
    assert.equal(f.scripts.panel.source, original); assert.equal(f.scripts.saveCopy.open, false);
    assert.equal(f.libraryIO.saves.length, 0); assert.equal(f.requests.length, 0); assert.equal(picks, 1);
    wait.resolve(scriptPackage()); await picking; f.render();
    f.scripts.actions.setSource('still forbidden'); await f.scripts.actions.runSelection(f.primaryTarget()); f.render();
    assert.equal(f.scripts.panel.source, original); assert.equal(f.requests.length, 0);
    assert.equal(f.scripts.actions.closePackage(), true); f.render();
    f.scripts.actions.setSource('allowed after cancel'); f.render(); assert.equal(f.scripts.panel.source, 'allowed after cancel');
  } finally { f.dispose(); }
});

test('actual import flushes original edits then stores package source, never current editor source', async () => {
  const f = workspaceScriptFixture();
  try {
    await f.ready(); f.scripts.actions.setSource('original edited code'); f.render();
    f.session.platform.pickScriptPackage = async () => scriptPackage({ source: 'distinct package code', categoryRawValue: 'markdown' });
    await f.scripts.actions.pickPackage(); f.render();
    const wait = f.libraryIO.deferSave(), confirming = f.scripts.actions.confirmPackage(); await flushScriptTasks(); f.render();
    f.scripts.actions.setSource('late forbidden edit'); assert.equal(await f.scripts.actions.confirmPackage(), false);
    assert.equal(f.scripts.actions.closePackage(), false); wait.resolve(); const imported = await confirming; f.render();
    assert.equal(imported.source, 'distinct package code'); assert.equal(imported.category, 'markdown');
    assert.equal(f.libraryIO.state.plugins.find(item => item.id === DEFAULT_SCRIPT_ID).source, 'original edited code');
    assert.equal(f.scripts.panel.source, imported.source); assert.equal(f.scripts.library.dirty, false);
    assert.equal(f.libraryIO.saves.length, 2); assert.equal(f.model.getValue(), 'first\n    foo\nlast');
  } finally { f.dispose(); }
});

test('actual partial selection keeps modal and native-confirmed copy, retry produces one item and one success', async () => {
  const f = workspaceScriptFixture();
  try {
    await f.ready(); f.session.platform.pickScriptPackage = async () => scriptPackage();
    await f.scripts.actions.pickPackage(); f.render();
    f.libraryIO.controls.onSave = (request, commit) => commit(request, { partial: true });
    assert.equal(await f.scripts.actions.confirmPackage(), false); f.render();
    const id = f.scripts.packages.createdId; assert.ok(id); assert.equal(f.scripts.packages.open, true);
    assert.equal(f.scripts.packages.error.code, 'scriptLibrarySelectionWrite');
    assert.equal(f.scripts.panel.selectedId, DEFAULT_SCRIPT_ID); assert.equal(f.calls.packageCompletions.length, 0);
    f.libraryIO.controls.onSave = null; const plugin = await f.scripts.actions.confirmPackage(); f.render();
    assert.equal(plugin.id, id); assert.equal(f.scripts.panel.selectedId, id);
    assert.equal(f.libraryIO.state.plugins.length, SCRIPT_PLUGINS.length + 1); assert.equal(f.calls.packageCompletions.length, 1);
  } finally { f.dispose(); }
});

test('actual export flushes code and holds action protection through native dialog result', async () => {
  const f = workspaceScriptFixture();
  try {
    await f.ready(); f.scripts.actions.setSource('fresh export code'); const wait = deferred(); let exportRequest;
    f.session.platform.exportScriptPackage = request => { exportRequest = request; return wait.promise; };
    const exporting = f.scripts.actions.exportPackage(); await flushScriptTasks(); f.render();
    assert.equal(exportRequest.id, DEFAULT_SCRIPT_ID); assert.equal(exportRequest.version, f.libraryIO.state.version);
    assert.equal(exportRequest.locale, 'en'); assert.equal(Object.hasOwn(exportRequest, 'source'), false);
    assert.equal(f.libraryIO.state.plugins.find(item => item.id === DEFAULT_SCRIPT_ID).source, 'fresh export code');
    assert.equal(f.scripts.packages.busy, true); f.scripts.actions.setSource('blocked');
    assert.equal(await f.scripts.actions.runCurrent(), null); assert.equal(await f.scripts.actions.selectScript(SCRIPT_PLUGINS[1].id), false);
    wait.resolve({ fileName: 'confirmed.npscript' }); await exporting; f.render();
    assert.equal(f.scripts.panel.source, 'fresh export code'); assert.equal(f.scripts.packages.busy, false);
    assert.deepEqual(f.calls.packageCompletions, [{ kind: 'export', fileName: 'confirmed.npscript' }]);
    assert.equal(f.requests.length, 0);
  } finally { f.dispose(); }
});

test('actual export refuses dirty-save failure and makes error available without opening an import modal', async () => {
  const f = workspaceScriptFixture();
  try {
    await f.ready(); let exports = 0; f.session.platform.exportScriptPackage = async () => { exports++; return { fileName: 'bad' }; };
    f.scripts.actions.setSource('unsaved code'); f.libraryIO.controls.failSave = { code: 'scriptLibraryWrite' };
    assert.equal(await f.scripts.actions.exportPackage(), false); f.render();
    assert.equal(exports, 0); assert.equal(f.scripts.packages.open, false);
    assert.equal(f.scripts.packages.error.code, 'scriptLibraryWrite'); assert.equal(f.scripts.library.dirty, true);
    assert.equal(f.calls.packageCompletions.length, 0);
  } finally { f.dispose(); }
});

test('actual runtime and unsaved preview protections reject package picker before native access', async () => {
  const f = workspaceScriptFixture();
  try {
    await f.ready(); let picks = 0; f.session.platform.pickScriptPackage = async () => { picks++; return scriptPackage(); };
    f.flags.dialog = {}; f.render(); assert.equal(await f.scripts.actions.pickPackage(), false);
    f.flags.dialog = null; f.render(); f.reply(completed(resultOf({ text: 'preview change' }))); await f.scripts.actions.runCurrent(); f.render();
    assert.ok(f.scripts.snapshot.preview); assert.equal(await f.scripts.actions.pickPackage(), false);
    assert.equal(picks, 0); assert.equal(f.model.getValue(), 'first\n    foo\nlast');
    f.scripts.actions.closePreview(); f.render(); assert.equal(await f.scripts.actions.pickPackage(), true);
  } finally { f.dispose(); }
});

test('actual unmount ignores a late native picker reply and never writes or executes imported source', async () => {
  const f = workspaceScriptFixture(); await f.ready(); const wait = deferred();
  f.session.platform.pickScriptPackage = () => wait.promise;
  const picking = f.scripts.actions.pickPackage(); f.dispose(); wait.resolve(scriptPackage());
  assert.equal(await picking, false); assert.equal(f.scripts.packageController.getSnapshot().open, false);
  assert.equal(f.libraryIO.saves.length, 0); assert.equal(f.requests.length, 0); assert.equal(f.calls.packageCompletions.length, 0);
});

test('actual root excludes package modal itself but keeps newly opened dialog and annotation protection', async () => {
  const f = workspaceScriptFixture();
  try {
    await f.ready(); f.session.platform.pickScriptPackage = async () => scriptPackage();
    await f.scripts.actions.pickPackage(); f.render();
    assert.equal(f.runtime.current.blocked, true); assert.equal(f.runtime.current.packageConfirmationBlocked, false);
    f.flags.dialog = {}; f.render(); assert.equal(await f.scripts.actions.confirmPackage(), false);
    assert.equal(f.libraryIO.saves.length, 0); assert.equal(f.scripts.packageController.getSnapshot().open, true);
    f.flags.dialog = null; f.flags.annotationPanel = {}; f.render();
    assert.equal(await f.scripts.actions.confirmPackage(), false); assert.equal(f.libraryIO.saves.length, 0);
    f.flags.annotationPanel = null; f.render(); const imported = await f.scripts.actions.confirmPackage(); f.render();
    assert.ok(imported.id); assert.equal(f.libraryIO.saves.length, 1); assert.equal(f.calls.packageCompletions.length, 1);
  } finally { f.dispose(); }
});

test('actual root stops import after source flush when a real file operation begins', async () => {
  const f = workspaceScriptFixture();
  try {
    await f.ready(); f.scripts.actions.setSource('persist original');
    f.session.platform.pickScriptPackage = async () => scriptPackage(); await f.scripts.actions.pickPackage(); f.render();
    const wait = f.libraryIO.deferSave(), confirming = f.scripts.actions.confirmPackage(); await flushScriptTasks();
    f.flags.executing = true; f.render(); wait.resolve(); assert.equal(await confirming, false); f.render();
    assert.equal(f.libraryIO.saves.length, 1); assert.equal(f.libraryIO.state.plugins.length, SCRIPT_PLUGINS.length);
    assert.equal(f.scripts.packages.error.code, 'scriptPackageUnavailable'); assert.equal(f.scripts.packages.open, true);
    assert.equal(f.calls.packageCompletions.length, 0); assert.equal(f.model.getValue(), 'first\n    foo\nlast');
    f.flags.executing = false; f.render(); assert.ok(await f.scripts.actions.confirmPackage());
  } finally { f.dispose(); }
});
