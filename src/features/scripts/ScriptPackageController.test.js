import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SCRIPT_ID, SCRIPT_PLUGINS } from './scriptCatalog.js';
import { libraryUser } from './scriptLibraryTestSupport.js';
import { normalizeScriptPackage } from './scriptPackageModels.js';
import { packageFixture, scriptPackage } from './scriptPackageTestSupport.js';
import { deferred, flushScriptTasks } from './scriptTestSupport.js';

test('picking uses the app locale and confirmation preserves package source without running it', async () => {
  const f = await packageFixture();
  const original = f.store.selected().source;
  f.state.candidate = scriptPackage({ name: '  Imported\u200b', summary: '\u0085description\u200b',
    source: 'while(true) {}\n\n原源码\r\n', categoryRawValue: 'unknown-category', schemaVersion: 37 });
  assert.equal(await f.controller.pick(), true);
  assert.deepEqual(f.picks, [{ locale: 'sv' }]);
  assert.equal(f.native.saves.length, 0); assert.equal(f.completed.length, 0);
  assert.equal(f.controller.getSnapshot().candidate.categoryRawValue, 'unknown-category');
  assert.equal(f.controller.getSnapshot().candidate.source, f.state.candidate.source);
  const plugin = await f.controller.confirm();
  assert.equal(plugin.name, 'Imported'); assert.equal(plugin.summary, 'description');
  assert.equal(plugin.source, f.state.candidate.source); assert.equal(plugin.category, 'general');
  assert.equal(plugin.kind, 'user'); assert.equal(plugin.isEnabled, true); assert.equal(plugin.isPinned, false);
  assert.equal(plugin.shortcutSlot, null); assert.equal(plugin.updatedAt, 123);
  assert.equal(f.native.state.plugins.find(item => item.id === DEFAULT_SCRIPT_ID).source, original);
  assert.equal(f.store.selected().id, plugin.id); assert.equal(f.imported.length, 1);
  assert.deepEqual(f.completed, [{ kind: 'import', name: 'Imported' }]);
  assert.deepEqual(f.controller.getSnapshot().notice,
    { localizationKey: 'app.imported_script_placeholder', params: { name: 'Imported' } });
  assert.equal(await f.controller.confirm(), false); assert.equal(f.native.saves.length, 1);
});

test('preview preserves empty lines and cuts exactly after the fourteenth LF-separated line', () => {
  const lines = Array.from({ length: 17 }, (_, index) => index % 3 === 0 ? '' : `line ${index + 1}`);
  const candidate = normalizeScriptPackage(scriptPackage({ source: lines.join('\n') }));
  assert.equal(candidate.previewSource, lines.slice(0, 14).join('\n'));
  assert.equal(candidate.source, lines.join('\n'));
  for (const raw of [null, scriptPackage({ source: 3 }), scriptPackage({ schemaVersion: 1.2 })]) {
    assert.throws(() => normalizeScriptPackage(raw), { code: 'scriptPackageInvalid' });
  }
});

test('cancel before or after the picker has no library writes or success feedback', async () => {
  const f = await packageFixture(); f.state.candidate = null;
  assert.equal(await f.controller.pick(), false); assert.equal(f.controller.getSnapshot().open, false);
  f.state.candidate = scriptPackage(); await f.controller.pick();
  assert.equal(f.controller.close(), true); assert.equal(await f.controller.confirm(), false);
  assert.equal(f.native.saves.length, 0); assert.equal(f.completed.length, 0);
});

test('import resolves canonically equal names but empty-name fallback follows main without suffixes', async () => {
  const g = await packageFixture();
  g.native.state.plugins.push(libraryUser('user.script.accent', 'code', { name: 'É' }),
    libraryUser('user.script.fallback', 'code', { name: 'app.my_script' }));
  await g.store.retry();
  g.state.candidate = scriptPackage({ name: ' e\u0301 ', summary: '\u200b\u0085' });
  await g.controller.pick(); const accent = await g.controller.confirm();
  assert.equal(accent.name, 'e\u0301-2');
  assert.equal(accent.summary, 'app.user_saved_script_placeholder:e\u0301-2');
  g.state.candidate = scriptPackage({ name: '\u200b\u0085' }); await g.controller.pick();
  assert.equal((await g.controller.confirm()).name, 'app.my_script');
});

test('primary save failure keeps candidate and retry reloads before saving the same proposal', async () => {
  const f = await packageFixture(); await f.controller.pick();
  f.native.controls.failSave = { code: 'scriptLibraryWrite' };
  assert.equal(await f.controller.confirm(), false);
  const first = f.controller.getSnapshot(); assert.ok(first.proposalId); assert.equal(first.createdId, null);
  assert.equal(first.open, true); assert.equal(first.error.code, 'scriptLibraryWrite'); assert.equal(f.completed.length, 0);
  f.native.controls.failSave = null;
  const plugin = await f.controller.confirm();
  assert.equal(plugin.id, first.proposalId); assert.equal(f.native.loads.length, 2);
  assert.equal(f.native.state.plugins.filter(item => item.id === plugin.id).length, 1);
  assert.equal(f.completed.length, 1);
});

test('selection partial adopts saved package and retry selects the same item only once', async () => {
  const f = await packageFixture(); await f.controller.pick();
  f.native.controls.onSave = (request, commit) => commit(request, { partial: true });
  assert.equal(await f.controller.confirm(), false);
  const { createdId } = f.controller.getSnapshot(); assert.ok(createdId);
  assert.equal(f.store.selected().id, DEFAULT_SCRIPT_ID); assert.equal(f.completed.length, 0);
  assert.equal(f.controller.getSnapshot().notice, null);
  f.native.controls.onSave = null; const plugin = await f.controller.confirm();
  assert.equal(plugin.id, createdId); assert.equal(f.native.loads.length, 2);
  assert.equal(f.native.state.plugins.length, SCRIPT_PLUGINS.length + 1);
  assert.equal(f.native.saves[1].plugins.length, f.native.saves[0].plugins.length);
  assert.equal(f.completed.length, 1);
});

test('unknown primary outcome reloads an already committed proposal without importing twice', async () => {
  const f = await packageFixture(); await f.controller.pick();
  f.native.controls.onSave = (request, commit) => { commit(request); throw { code: 'scriptLibraryWrite' }; };
  assert.equal(await f.controller.confirm(), false); const id = f.controller.getSnapshot().proposalId;
  f.native.controls.onSave = null; const plugin = await f.controller.confirm();
  assert.equal(plugin.id, id); assert.equal(f.native.state.plugins.length, SCRIPT_PLUGINS.length + 1);
  assert.equal(f.completed.length, 1);
});

test('confirmation retries a failed initial source flush before it has allocated an import proposal', async () => {
  const f = await packageFixture(); f.store.setSource('local original code'); await f.controller.pick();
  f.native.controls.failSave = { code: 'scriptLibraryWrite' };
  assert.equal(await f.controller.confirm(), false);
  assert.equal(f.controller.getSnapshot().proposalId, null); assert.equal(f.store.getSnapshot().dirty, true);
  f.native.controls.failSave = null;
  const imported = await f.controller.confirm();
  assert.ok(imported.id); assert.equal(f.native.loads.length, 2);
  assert.equal(f.native.state.plugins.find(item => item.id === DEFAULT_SCRIPT_ID).source, 'local original code');
  assert.equal(imported.source, f.state.candidate.source); assert.equal(f.completed.length, 1);
});

test('retrying initial source flush refuses to overwrite external source changes', async () => {
  const f = await packageFixture(); f.store.setSource('local dirty'); await f.controller.pick();
  f.native.controls.failSave = { code: 'scriptLibraryChanged' }; await f.controller.confirm();
  f.native.controls.failSave = null;
  f.native.state.plugins = f.native.state.plugins.map(item => item.id === DEFAULT_SCRIPT_ID ? { ...item, source: 'external new source' } : item);
  f.native.state.version = 'external-version'; const writes = f.native.saves.length;
  assert.equal(await f.controller.confirm(), false);
  assert.equal(f.controller.getSnapshot().open, true); assert.equal(f.controller.getSnapshot().error.code, 'scriptLibraryConflict');
  assert.equal(f.native.saves.length, writes); assert.equal(f.store.selected().source, 'local dirty');
  assert.equal(f.store.getSnapshot().dirty, true); assert.equal(f.completed.length, 0);
});

test('export first flushes dirty source and sends only confirmed ID/version/app locale', async () => {
  const f = await packageFixture(); f.store.setSource('最新源码');
  const result = await f.controller.export();
  assert.equal(result.fileName, 'saved.npscript'); assert.equal(f.native.saves.length, 1);
  assert.equal(f.native.state.plugins.find(item => item.id === DEFAULT_SCRIPT_ID).source, '最新源码');
  assert.deepEqual(f.exports, [{ id: DEFAULT_SCRIPT_ID, version: f.native.state.version, locale: 'sv' }]);
  assert.deepEqual(f.completed, [{ kind: 'export', fileName: 'saved.npscript' }]);
  assert.deepEqual(f.controller.getSnapshot().notice,
    { localizationKey: 'app.exported_to_placeholder', params: { fileName: 'saved.npscript' } });
});

test('failed dirty flush prevents export and retains unsaved code', async () => {
  const f = await packageFixture(); f.store.setSource('unsaved');
  f.native.controls.failSave = { code: 'scriptLibraryWrite' };
  assert.equal(await f.controller.export(), false); assert.equal(f.exports.length, 0);
  assert.equal(f.store.selected().source, 'unsaved'); assert.equal(f.store.getSnapshot().dirty, true);
  assert.equal(f.controller.getSnapshot().error.code, 'scriptLibraryWrite'); assert.equal(f.completed.length, 0);
});

test('only user scripts export and native cancellation/read failure never shows success', async () => {
  const f = await packageFixture(); await f.store.select(SCRIPT_PLUGINS[1].id);
  assert.equal(await f.controller.export(), false); assert.equal(f.exports.length, 0);
  assert.equal(f.controller.getSnapshot().error.code, 'scriptPackageUserOnly');
  await f.store.select(DEFAULT_SCRIPT_ID); f.state.exported = null;
  assert.equal(await f.controller.export(), false); assert.equal(f.completed.length, 0);
  f.platform.exportScriptPackage = async () => { throw { code: 'scriptPackageRead' }; };
  assert.equal(await f.controller.export(), false); assert.equal(f.controller.getSnapshot().error.code, 'scriptPackageRead');
  f.platform.pickScriptPackage = async () => { throw { code: 'scriptPackageInvalid' }; };
  assert.equal(await f.controller.pick(), false); assert.equal(f.controller.getSnapshot().open, false);
  assert.equal(f.controller.getSnapshot().error.code, 'scriptPackageInvalid'); assert.equal(f.completed.length, 0);
});

test('picker and export stay exclusive until native reply and dispose ignores late picker result', async () => {
  const f = await packageFixture(), wait = deferred(); let picks = 0;
  f.platform.pickScriptPackage = () => { picks++; return wait.promise; };
  const picking = f.controller.pick();
  assert.equal(await f.controller.pick(), false); assert.equal(await f.controller.export(), false);
  assert.equal(f.controller.close(), false); assert.equal(picks, 1);
  f.controller.dispose(); wait.resolve(scriptPackage()); assert.equal(await picking, false);
  assert.equal(f.controller.getSnapshot().open, false); assert.equal(f.native.saves.length, 0);
  const g = await packageFixture(), exportWait = deferred();
  g.platform.exportScriptPackage = () => exportWait.promise; const exporting = g.controller.export();
  await flushScriptTasks(); assert.equal(g.controller.protected(), true); assert.equal(g.controller.close(), false);
  assert.equal(await g.controller.pick(), false); exportWait.resolve({ fileName: 'out.npscript' });
  await exporting; assert.equal(g.controller.protected(), false);
});

test('repeated confirmation and disposal during an authorized save never duplicate or reopen UI', async () => {
  const f = await packageFixture(); await f.controller.pick(); const wait = f.native.deferSave();
  const saving = f.controller.confirm(); await flushScriptTasks();
  assert.equal(await f.controller.confirm(), false); assert.equal(f.controller.close(), false);
  f.controller.dispose(); wait.resolve(); assert.equal(await saving, false);
  assert.equal(f.native.state.plugins.length, SCRIPT_PLUGINS.length + 1);
  assert.equal(f.completed.length, 0); assert.equal(f.imported.length, 0);
});

test('existing workspace protection rejects package actions before a native dialog', async () => {
  const f = await packageFixture(); f.state.blocked = true;
  assert.equal(await f.controller.pick(), false); assert.equal(await f.controller.export(), false);
  assert.equal(f.picks.length, 0); assert.equal(f.exports.length, 0);
});

test('confirmation ignores its own modal block but refuses an independently protected workspace', async () => {
  const f = await packageFixture(); await f.controller.pick();
  f.state.blocked = true; f.state.confirmationBlocked = true;
  assert.equal(await f.controller.confirm(), false); assert.equal(f.native.saves.length, 0);
  assert.equal(f.controller.getSnapshot().open, true); assert.equal(f.controller.getSnapshot().error.code, 'scriptPackageUnavailable');
  f.state.confirmationBlocked = false;
  assert.ok(await f.controller.confirm()); assert.equal(f.native.saves.length, 1); assert.equal(f.completed.length, 1);
});

test('protection opened during source flush prevents the subsequent imported item write', async () => {
  const f = await packageFixture(); f.store.setSource('edited original'); await f.controller.pick();
  const wait = f.native.deferSave(), confirming = f.controller.confirm(); await flushScriptTasks();
  f.state.confirmationBlocked = true; wait.resolve(); assert.equal(await confirming, false);
  assert.equal(f.native.saves.length, 1); assert.equal(f.native.state.plugins.length, SCRIPT_PLUGINS.length);
  assert.equal(f.controller.getSnapshot().open, true); assert.equal(f.controller.getSnapshot().error.code, 'scriptPackageUnavailable');
  assert.equal(f.completed.length, 0);
  f.state.confirmationBlocked = false; assert.ok(await f.controller.confirm());
  assert.equal(f.native.state.plugins.length, SCRIPT_PLUGINS.length + 1);
});

test('protection opened during reload or synchronous save publication is checked before native write', async () => {
  const f = await packageFixture(); await f.controller.pick(); f.native.controls.failSave = { code: 'scriptLibraryWrite' };
  await f.controller.confirm(); f.native.controls.failSave = null;
  const loading = deferred(); f.native.controls.onLoad = () => loading.promise;
  const retrying = f.controller.confirm(); await flushScriptTasks(); const writes = f.native.saves.length;
  f.state.confirmationBlocked = true; loading.resolve(f.native.response()); assert.equal(await retrying, false);
  assert.equal(f.native.saves.length, writes); assert.equal(f.completed.length, 0);
  const g = await packageFixture(); await g.controller.pick();
  const unsubscribe = g.store.subscribe(() => { if (g.store.getSnapshot().saving) g.state.confirmationBlocked = true; });
  assert.equal(await g.controller.confirm(), false); unsubscribe();
  assert.equal(g.native.saves.length, 0); assert.equal(g.controller.getSnapshot().error.code, 'scriptPackageUnavailable');
  assert.equal(g.controller.getSnapshot().open, true); assert.equal(g.completed.length, 0);
});
