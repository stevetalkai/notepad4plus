import test from 'node:test';
import assert from 'node:assert/strict';
import { ScriptWindowHost } from './ScriptWindowHost.js';
import { performScriptWindowAction } from './scriptWindowActions.js';
import { scriptWindowFrame } from './scriptWindowFrame.js';
import { libraryPlatformFixture } from '../scripts/scriptLibraryTestSupport.js';
import { SCRIPT_PLUGINS } from '../scripts/scriptCatalog.js';
import { scriptActionFixture } from '../scripts/scriptAppActionsTestSupport.js';

const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
async function fixture() {
  const native = libraryPlatformFixture(), libraryStore = native.createStore(); await libraryStore.connect();
  const calls = [], errors = [], callbacks = {};
  const plain = { protected: () => false, getSnapshot: () => ({ open: false }), canOpen: () => true };
  const scripts = { libraryStore, controller: { getSnapshot: () => ({ busy: false }) },
    shareController: plain, packageController: plain, pinnedController: plain,
    demo: { controller: plain, actions: {} }, panel: { busy: false }, saveCopy: { open: false },
    actions: { hidePanel: () => calls.push('hide'), cancel: () => calls.push('cancel'),
      runCurrent: () => calls.push('run'), setPinned: (...args) => calls.push(args) } };
  const platform = {
    onScriptWindowAction: async callback => { callbacks.action = callback; return () => {}; },
    onScriptWindowClosed: async callback => { callbacks.closed = callback; return () => {}; },
    onScriptWindowMainQuit: async () => () => {},
    openScriptWindow: async () => { calls.push('open'); return 'window-one'; }, closeScriptWindow: async () => calls.push('close'),
    publishScriptWindowState: async () => calls.push('frame'),
    finishScriptWindowAction: async (id, result) => calls.push(['ack', id, result]),
    flushScriptWindow: async id => { calls.push(['flush', id]); },
  };
  const host = new ScriptWindowHost({ platform, getScripts: () => scripts,
    getFrame: () => scriptWindowFrame({ scripts, locale: 'en', appearance: { theme: 'dark' } }),
    onError: error => errors.push(error) });
  return { native, scripts, platform, host, calls, errors, callbacks };
}

test('duplicate opens share creation and closing acknowledges first without cancelling execution', async () => {
  const f = await fixture(), opening = deferred();
  f.platform.openScriptWindow = async () => { f.calls.push('open'); await opening.promise; return 'window-one'; };
  const one = f.host.open(), two = f.host.open(); assert.equal(one, two);
  opening.resolve(); await one;
  await f.host.receive({ id: 'close-request', request: { name: 'closePanel', payload: { args: [] } } });
  assert.equal(f.calls.filter(item => item === 'open').length, 1);
  assert.ok(f.calls.findIndex(item => item[0] === 'ack') < f.calls.indexOf('close'));
  assert.equal(f.calls.includes('cancel'), false); assert.equal(f.host.getSnapshot().active, false);
  f.host.dispose();
});

test('late native close is ignored during and after reopening while the current close is applied', async () => {
  const f = await fixture(); await f.host.open(); await f.host.close();
  const opening = deferred(); f.platform.openScriptWindow = async () => { await opening.promise; return 'window-two'; };
  const reopened = f.host.open(); await Promise.resolve();
  f.callbacks.closed('window-one'); opening.resolve(); await reopened;
  f.callbacks.closed('window-one'); assert.equal(f.host.getSnapshot().active, true);
  f.callbacks.closed('window-two'); assert.equal(f.host.getSnapshot().active, false); f.host.dispose();
});

test('owner quit waits for matching source flush and ignores an old response', async () => {
  const f = await fixture(); await f.host.open();
  let done = false;
  const quitting = f.host.prepareQuit().then(() => { done = true; });
  const id = f.calls.find(item => item[0] === 'flush')[1];
  f.host.finishQuitFlush('old-window', { accepted: true }); await Promise.resolve(); assert.equal(done, false);
  await f.host.receive({ id: 'flush-request', request: { name: 'flush', payload: { args: [{ id, accepted: true }] } } });
  await quitting; assert.equal(done, true); f.host.dispose();
});

test('source conflict prevents owner quit and preserves the open window', async () => {
  const f = await fixture(); await f.host.open();
  const quitting = f.host.prepareQuit();
  const rejected = assert.rejects(quitting, { code: 'scriptWindowChanged' });
  const id = f.calls.find(item => item[0] === 'flush')[1];
  await f.host.receive({ id: 'failed-flush', request: { name: 'flush', payload: {
    args: [{ id, accepted: false, error: { code: 'scriptWindowChanged' } }] } } });
  await rejected; assert.equal(f.calls.includes('close'), false); assert.equal(f.host.getSnapshot().active, true);
  f.host.dispose();
});

test('late edit targets its original script while stale selected execution is refused', async () => {
  const f = await fixture(), original = f.scripts.libraryStore.selected();
  await f.scripts.libraryStore.select(SCRIPT_PLUGINS.find(item => item.id !== original.id).id);
  const perform = request => performScriptWindowAction({ scripts: f.scripts, platform: f.platform, request });
  assert.deepEqual(await perform({ name: 'setSource', payload: {
    id: original.id, source: 'new code', expectedSource: original.source } }),
  { accepted: true, id: original.id, source: 'new code' });
  assert.equal((await perform({ name: 'runCurrent', payload: { selectedId: original.id, args: [] } })).error.code, 'scriptWindowChanged');
  assert.equal((await perform({ name: 'setSource', payload: {
    id: original.id, source: 'stale', expectedSource: original.source } })).accepted, false);
  assert.equal(f.calls.includes('run'), false); await f.scripts.libraryStore.flush(); f.host.dispose();
});

test('optional script id survives JSON null while unknown or mistyped actions are refused', async () => {
  const f = await fixture(), selectedId = f.scripts.libraryStore.getSnapshot().selectedId;
  const perform = (name, args) => performScriptWindowAction({ scripts: f.scripts, platform: f.platform,
    request: { name, payload: { args, selectedId } } });
  assert.equal((await perform('setPinned', [true, null])).accepted, true);
  assert.deepEqual(f.calls[0], [true, undefined]);
  assert.equal((await perform('runCurrent', ['extra'])).accepted, false);
  assert.equal((await perform('destroy', [])).accepted, false); f.host.dispose();
});

test('published frame sends one selected source and no body model or other scripts source', async () => {
  const f = await fixture(); f.scripts.panel.bodyModel = { getValue() { throw Error('body read'); } };
  const frame = scriptWindowFrame({ scripts: f.scripts, locale: 'en', appearance: {} });
  assert.equal(frame.panel.source, f.scripts.libraryStore.selected().source);
  assert.equal(frame.panel.plugins.every(plugin => !Object.hasOwn(plugin, 'source')), true);
  assert.equal(frame.panel.library.plugins.every(plugin => !Object.hasOwn(plugin, 'source')), true);
  assert.equal(Object.hasOwn(frame.panel, 'bodyModel'), false); f.host.dispose();
});

test('app quit flushes script code again after body confirmation and stops on final conflict', async () => {
  for (const finalConflict of [false, true]) {
    const f = scriptActionFixture('body'), events = [];
    let flushes = 0;
    f.props.scripts.windowHost = { prepareQuit: async () => {
      events.push('code'); if (++flushes === 2 && finalConflict) throw { code: 'scriptWindowChanged' };
    } };
    f.props.scripts.actions.flushLibrary = async () => { events.push('library'); return true; };
    f.props.session.prepareQuit = async () => { events.push('body'); return true; };
    await f.action('quit');
    assert.deepEqual(events, finalConflict ? ['code', 'library', 'body', 'code']
      : ['code', 'library', 'body', 'code', 'library']);
    assert.equal(f.calls.destroy, finalConflict ? 0 : 1);
    assert.equal(f.calls.errors.length, finalConflict ? 1 : 0);
  }
});
