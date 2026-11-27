import test from 'node:test';
import assert from 'node:assert/strict';
import { ScriptShareController } from './ScriptShareController.js';
import { libraryPlatformFixture } from './scriptLibraryTestSupport.js';
import { SCRIPT_PLUGINS } from './scriptCatalog.js';
import { deferred, flushScriptTasks } from './scriptTestSupport.js';
import { workspaceScriptFixture } from './scriptWorkspacePreparationTestSupport.js';

async function fixture() {
  const native = libraryPlatformFixture(), store = native.createStore();
  await store.connect();
  const calls = [], state = { blocked: false, response: { status: 'requested', fileName: 'shared.nppscript' },
    targets: [{ id: 'system', titleKey: 'app.share_script' }], listError: null, nativeError: null, wait: null, loads: 0, started: deferred() };
  Object.assign(native.platform, {
    async listScriptShareTargets() { state.loads++; if (state.listError) throw state.listError; return state.targets; },
    async shareScriptPackage(request) { calls.push(request); state.started.resolve(); if (state.nativeError) throw state.nativeError; return state.wait ? state.wait.promise : state.response; },
  });
  const controller = new ScriptShareController({ libraryStore: store, platform: native.platform,
    getLocale: () => 'sv', getBlocked: () => state.blocked });
  await controller.connect();
  return { native, store, calls, state, controller };
}

test('disabled user scripts including the draft share the latest confirmed source/version; built-ins never invoke sharing', async () => {
  const f = await fixture();
  try {
    await f.store.setEnabled(false); f.store.setSource('new source that must be saved');
    const selected = f.store.selected(); await f.controller.share('system');
    assert.deepEqual(f.calls, [{ id: selected.id, version: f.native.state.version, locale: 'sv', target: 'system' }]);
    assert.equal(f.native.state.plugins.find(item => item.id === selected.id).source, 'new source that must be saved');
    assert.equal(f.controller.getSnapshot().notice.localizationKey, 'app.script_share_requested');
    await f.store.select(SCRIPT_PLUGINS[1].id); assert.equal(await f.controller.share('system'), false);
    assert.equal(f.controller.getSnapshot().error.code, 'scriptPackageUserOnly'); assert.equal(f.calls.length, 1);
  } finally { f.controller.dispose(); }
});

test('failed source flush prevents sharing and retains the source; protection or editing during an in-flight flush rejects the old request', async () => {
  const f = await fixture();
  try {
    f.store.setSource('unsaved'); f.native.controls.failSave = { code: 'scriptLibraryWrite' };
    assert.equal(await f.controller.share('system'), false); assert.equal(f.calls.length, 0);
    assert.equal(f.store.selected().source, 'unsaved'); assert.equal(f.store.getSnapshot().dirty, true);
    f.native.controls.failSave = null;
    const wait = f.native.deferSave(), pending = f.controller.share('system');
    await flushScriptTasks(); f.state.blocked = true; wait.resolve(); await pending;
    assert.equal(f.calls.length, 0); assert.equal(f.controller.getSnapshot().error.code, 'scriptShareUnavailable');
    f.state.blocked = false; f.store.setSource('first');
    const next = f.native.deferSave(), changing = f.controller.share('system');
    await flushScriptTasks(); f.store.setSource('newer'); next.resolve(); await changing;
    assert.equal(f.calls.length, 0); assert.equal(f.controller.getSnapshot().error.code, 'scriptShareChanged');
    assert.equal(f.store.selected().source, 'newer');
    f.native.controls.onSave = null; await f.controller.share('system'); assert.equal(f.calls.length, 1);
  } finally { f.controller.dispose(); }
});

test('cancelled, unknown, failed and malformed responses never publish a successful request notice', async () => {
  const f = await fixture();
  try {
    for (const [response, error] of [[{ status: 'cancelled', fileName: 'shared.nppscript' }, null],
      [{ status: 'unknown', fileName: 'shared.nppscript' }, 'scriptShareUnknown'],
      [{ status: 'sent', fileName: 'shared.nppscript' }, 'scriptShareUnavailable']]) {
      f.state.response = response; await f.controller.share('system');
      assert.equal(f.controller.getSnapshot().notice, null); assert.equal(f.controller.getSnapshot().error?.code ?? null, error);
      assert.equal(f.controller.getSnapshot().busy, false);
    }
    f.state.nativeError = { code: 'scriptShareFailed' }; await f.controller.share('system');
    assert.equal(f.controller.getSnapshot().notice, null); assert.equal(f.controller.getSnapshot().error.code, 'scriptShareFailed');
  } finally { f.controller.dispose(); }
});

test('capability errors require explicit retry, validate the target labels and keep Linux request states distinct', async () => {
  const f = await fixture();
  try {
    f.state.listError = { code: 'scriptShareUnavailable' }; await f.controller.loadTargets();
    const loads = f.state.loads; await flushScriptTasks(); assert.equal(f.state.loads, loads);
    assert.equal(f.controller.getSnapshot().ready, false);
    f.state.listError = null; f.state.targets = [{ id: 'email', titleKey: 'app.share_script' }];
    await f.controller.loadTargets(); assert.equal(f.controller.getSnapshot().error.code, 'scriptShareUnavailable');
    f.state.targets = [{ id: 'email', titleKey: 'app.script_share_email' }, { id: 'openWith', titleKey: 'app.script_share_open_with' }];
    await f.controller.loadTargets();
    await f.controller.share('email'); assert.equal(f.controller.getSnapshot().notice.localizationKey, 'app.script_share_email_requested');
    await f.controller.share('openWith'); assert.equal(f.controller.getSnapshot().notice.localizationKey, 'app.script_share_open_with_requested');
    assert.deepEqual(f.calls.map(request => request.target), ['email', 'openWith']);
    assert.equal(await f.controller.share('/arbitrary/path'), false); assert.equal(f.calls.length, 2);
    f.state.targets = []; await f.controller.loadTargets(); assert.equal(f.controller.getSnapshot().ready, true);
    assert.equal(await f.controller.share('system'), false);
  } finally { f.controller.dispose(); }
});

test('pending native request excludes repeated sharing and disposal ignores its late result', async () => {
  const f = await fixture();
  f.state.wait = deferred();
  const pending = f.controller.share('system'); await f.state.started.promise;
  assert.equal(f.controller.protected(), true); assert.equal(await f.controller.share('system'), false);
  const snapshot = f.controller.getSnapshot(); f.controller.dispose();
  f.state.wait.resolve({ status: 'requested', fileName: 'late.nppscript' }); assert.equal(await pending, false);
  assert.equal(f.controller.getSnapshot(), snapshot); assert.equal(f.calls.length, 1);
});

test('actual hook sharing blocks code, selection, package, demo, pin and external opens without touching body or editor selection', async () => {
  const f = workspaceScriptFixture();
  try {
    await f.ready(); await f.scripts.shareController.connect(); f.render();
    const source = f.scripts.panel.source, body = f.model.getValue(), version = f.model.getAlternativeVersionId();
    const selection = f.primary.getSelection(), wait = deferred(), entered = deferred();
    f.session.platform.shareScriptPackage = () => { entered.resolve(); return wait.promise; };
    const pending = f.scripts.actions.sharePackage('system'); await entered.promise; f.render();
    assert.equal(f.scripts.share.busy, true); assert.equal(f.scripts.isExternalBlocked(), true);
    f.scripts.actions.setSource('must not replace source');
    assert.equal(await f.scripts.actions.selectScript(SCRIPT_PLUGINS[1].id), false);
    assert.equal(await f.scripts.actions.pickPackage(), false); assert.equal(f.scripts.actions.runCurrent(), null);
    assert.equal(f.scripts.actions.openDemo(), null); assert.equal(await f.scripts.actions.setPinned(true), false);
    wait.resolve({ status: 'cancelled', fileName: 'cancelled.nppscript' }); await pending; f.render();
    assert.equal(f.scripts.panel.source, source); assert.equal(f.model.getValue(), body);
    assert.equal(f.model.getAlternativeVersionId(), version); assert.deepEqual(f.primary.getSelection(), selection);
    assert.equal(f.scripts.share.notice, null);
  } finally { f.dispose(); }
});
