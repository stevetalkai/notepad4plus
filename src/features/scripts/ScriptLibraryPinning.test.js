import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SCRIPT_ID, SCRIPT_PLUGINS } from './scriptCatalog.js';
import { libraryPlatformFixture, libraryUser } from './scriptLibraryTestSupport.js';
import { deferred, flushScriptTasks } from './scriptTestSupport.js';

test('pin flushes dirty code first and only native confirmation changes pin fields', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  store.setSource('local code'); const wait = native.deferPinChange(), pinning = store.setPinned(true);
  await flushScriptTasks();
  assert.equal(native.saves.length, 1); assert.equal(store.selected().isPinned, false); assert.equal(store.getSnapshot().saving, true);
  assert.equal(native.state.plugins[0].source, 'local code');
  assert.deepEqual(native.pinChanges, [{ version: native.state.version, id: DEFAULT_SCRIPT_ID, locale: 'zh-Hans', action: { type: 'pin', value: true } }]);
  wait.resolve(); assert.equal(await pinning, true);
  assert.equal(store.selected().isPinned, true); assert.equal(store.selected().shortcutSlot, 1);
  assert.equal(store.getSnapshot().dirty, false); assert.equal(store.getSnapshot().saving, false); assert.equal(native.timers.size, 0);
});

test('free native response replaces the previous pin while frontend does not submit a quota or client date', async () => {
  const old = libraryUser('user.old', 'old', { isPinned: true, pinnedAt: 100, shortcutSlot: 8 });
  const native = libraryPlatformFixture(); native.state.plugins.push(old);
  const store = native.createStore(); await store.connect(); assert.equal(await store.setPinned(true), true);
  assert.equal(store.getSnapshot().plugins.filter(item => item.isPinned).length, 1);
  const previous = store.getSnapshot().plugins.find(item => item.id === old.id);
  assert.equal(previous.isPinned, false); assert.equal(previous.pinnedAt, null); assert.equal(previous.shortcutSlot, null);
  assert.deepEqual(Object.keys(native.pinChanges[0]).sort(), ['action', 'id', 'locale', 'version']);
  assert.equal(store.selected().pinnedAt, native.state.plugins[0].pinnedAt);
});

test('slot 9 auto-pins an unpinned script, no shortcut keeps it pinned, and unpin clears all metadata', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  assert.equal(await store.setShortcutSlot(9), true); const time = store.selected().pinnedAt;
  assert.equal(store.selected().isPinned, true); assert.equal(store.selected().shortcutSlot, 9);
  assert.equal(await store.setShortcutSlot(null), true);
  assert.equal(store.selected().isPinned, true); assert.equal(store.selected().shortcutSlot, null); assert.equal(store.selected().pinnedAt, time);
  assert.equal(await store.setPinned(false), true);
  assert.equal(store.selected().isPinned, false); assert.equal(store.selected().shortcutSlot, null); assert.equal(store.selected().pinnedAt, null);
});

test('disabled script may be pinned and an explicit row ID does not change selected script', async () => {
  const native = libraryPlatformFixture(); native.state.plugins.push(libraryUser('user.disabled', 'source', { isEnabled: false }));
  const store = native.createStore(); await store.connect();
  assert.equal(await store.setPinned(true, 'user.disabled'), true);
  assert.equal(store.selected().id, DEFAULT_SCRIPT_ID);
  const pinned = store.getSnapshot().plugins.find(item => item.id === 'user.disabled');
  assert.equal(pinned.isPinned, true); assert.equal(pinned.isEnabled, false);
});

test('invalid slots, pin values, unknown IDs, and native read-only library never send a pin command', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  for (const slot of [0, 10, -1, '1', 1.1, undefined, true, NaN]) assert.equal(await store.setShortcutSlot(slot), false);
  for (const value of [null, 1, 'true']) assert.equal(await store.setPinned(value), false);
  assert.equal(await store.setPinned(true, 'absent'), false); assert.equal(native.pinChanges.length, 0);
  const readOnly = libraryPlatformFixture({ writable: false }), readOnlyStore = readOnly.createStore(); await readOnlyStore.connect();
  assert.equal(await readOnlyStore.setPinned(true), false); assert.equal(readOnly.pinChanges.length, 0);
  assert.equal(readOnlyStore.getSnapshot().warning.code, 'scriptLibraryReadOnly');
});

test('initial load resolves selected ID before a default-target pin operation', async () => {
  const native = libraryPlatformFixture(); native.state.plugins.push(libraryUser('user.selected'));
  native.state.selectedId = 'user.selected'; const loading = deferred(); native.controls.onLoad = () => loading.promise;
  const store = native.createStore(), pinning = store.setPinned(true); await flushScriptTasks();
  assert.equal(native.pinChanges.length, 0); loading.resolve(native.response()); assert.equal(await pinning, true);
  assert.equal(native.pinChanges[0].id, 'user.selected'); assert.equal(store.selected().isPinned, true);
});

test('failed dirty save prevents pinning and retains latest editable source', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect(); store.setSource('unsaved');
  native.controls.failSave = { code: 'scriptLibraryWrite' };
  assert.equal(await store.setPinned(true), false); assert.equal(native.pinChanges.length, 0);
  assert.equal(store.selected().source, 'unsaved'); assert.equal(store.selected().isPinned, false); assert.equal(store.getSnapshot().dirty, true);
});

test('editing while native pin is pending survives its reply and a subsequent generic save preserves pin metadata', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  const wait = native.deferPinChange(), pinning = store.setPinned(true); await flushScriptTasks(); store.setSource('later source');
  wait.resolve(); assert.equal(await pinning, true);
  assert.equal(store.selected().source, 'later source'); assert.equal(store.getSnapshot().dirty, true);
  const pinnedAt = store.selected().pinnedAt; assert.equal(await store.flush(), true);
  assert.equal(native.state.plugins[0].source, 'later source'); assert.equal(store.selected().isPinned, true);
  assert.equal(store.selected().pinnedAt, pinnedAt); assert.equal(store.selected().shortcutSlot, 1);
});

test('pin waits for newer edits received during its initial source flush and uses that confirmed version', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  store.setSource('first code'); const wait = native.deferSave(), pinning = store.setPinned(true); await flushScriptTasks();
  store.setSource('newer code'); wait.resolve(); assert.equal(await pinning, true);
  assert.equal(native.saves.length, 2); assert.equal(native.maxWrites, 1); assert.equal(native.pinChanges.length, 1);
  assert.equal(native.pinChanges[0].version, 'v3'); assert.equal(store.selected().source, 'newer code');
  assert.equal(store.selected().isPinned, true); assert.equal(store.getSnapshot().dirty, false);
});

test('reverting an edit while pin is pending does not falsely keep code dirty or overwrite the original', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  const original = store.selected().source, wait = native.deferPinChange(), pinning = store.setPinned(true); await flushScriptTasks();
  store.setSource('temporary'); store.setSource(original); wait.resolve(); assert.equal(await pinning, true);
  assert.equal(store.selected().source, original); assert.equal(store.getSnapshot().dirty, false);
  assert.equal(await store.flush(), true); assert.equal(native.saves.length, 0);
});

test('no-op requests accept an unchanged confirmed version without refreshing metadata', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  assert.equal(await store.setPinned(false), true); assert.equal(store.getSnapshot().version, 'v1');
  assert.equal(await store.setShortcutSlot(null), true); assert.equal(store.getSnapshot().version, 'v1');
  assert.equal(store.selected().isPinned, false); assert.equal(store.selected().pinnedAt, null);
});

test('two queued clicks use confirmed versions, remain serial, and repeated pin does not refresh its time', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  const wait = native.deferPinChange(), first = store.setPinned(true), second = store.setPinned(true);
  await flushScriptTasks(); assert.equal(native.pinChanges.length, 1); wait.resolve();
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.equal(native.maxWrites, 1); assert.equal(native.pinChanges.length, 2);
  assert.notEqual(native.pinChanges[0].version, native.pinChanges[1].version);
  assert.equal(store.selected().pinnedAt, 2001); assert.equal(native.state.version, 'v2');
});

test('pin failure never changes fields and explicit retry reloads an uncertain committed operation', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  native.controls.failPinChange = { code: 'scriptLibraryWrite' };
  assert.equal(await store.setPinned(true), false); assert.equal(store.selected().isPinned, false);
  native.controls.failPinChange = null;
  native.controls.onPinChange = (request, commit) => { commit(request); throw { code: 'scriptLibraryWrite' }; };
  assert.equal(await store.setPinned(true), false); assert.equal(store.selected().isPinned, false);
  native.controls.onPinChange = null; assert.equal(await store.retry(), true);
  const time = store.selected().pinnedAt; assert.equal(store.selected().isPinned, true);
  assert.equal(await store.setPinned(true), true); assert.equal(store.selected().pinnedAt, time);
  assert.equal(native.state.version, store.getSnapshot().version);
});

test('selection-write partial confirms the saved pin and keeps warning without repeating the action', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  native.controls.onPinChange = (request, commit) => commit(request, { partial: true });
  assert.equal(await store.setPinned(true), true);
  assert.equal(store.selected().isPinned, true); assert.equal(store.getSnapshot().warning.code, 'scriptLibrarySelectionWrite');
  assert.equal(native.pinChanges.length, 1); assert.equal(store.getSnapshot().version, native.state.version);
  native.controls.onPinChange = null; assert.equal(await store.retry(), true);
  assert.equal(native.pinChanges.length, 1); assert.equal(store.selected().isPinned, true);
});

test('ordinary warning is not treated as a successful native pin acknowledgement', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  native.controls.onPinChange = () => ({ ...native.response(), warning: { code: 'scriptLibraryUnavailable' } });
  assert.equal(await store.setPinned(true), false); assert.equal(store.selected().isPinned, false);
  assert.equal(store.getSnapshot().version, 'v1'); assert.equal(store.getSnapshot().warning.code, 'scriptLibraryUnavailable');
});

test('a locale change updates native draft labels without rejecting its confirmed pin or changing source', async () => {
  const native = libraryPlatformFixture();
  Object.assign(native.state.plugins[0], { name: 'Editable draft', summary: 'Run your JavaScript', source: 'custom draft source' });
  const store = native.createStore(); let locale = 'en'; store.getLocale = () => locale;
  await store.connect(); locale = 'zh-Hans';
  native.controls.onPinChange = (request, commit) => {
    assert.equal(request.locale, 'zh-Hans');
    Object.assign(native.state.plugins[0], { name: '脚本草稿', summary: '运行你的 JavaScript' });
    return commit(request);
  };
  assert.equal(await store.setPinned(true), true);
  assert.equal(store.selected().name, '脚本草稿'); assert.equal(store.selected().summary, '运行你的 JavaScript');
  assert.equal(store.selected().source, 'custom draft source'); assert.equal(store.selected().isPinned, true);
  assert.equal(store.getSnapshot().warning, null); assert.equal(store.getSnapshot().dirty, false);
});

for (const field of ['name', 'summary']) {
  test(`localized draft replies still reject an unexpected user-script ${field} change`, async () => {
    const native = libraryPlatformFixture(); native.state.plugins.push(libraryUser('user.unchanged'));
    const store = native.createStore(); await store.connect();
    native.controls.onPinChange = (request, commit) => {
      const result = commit(request);
      Object.assign(result.plugins[0], { name: '脚本草稿', summary: '运行你的 JavaScript' });
      result.plugins.find(plugin => plugin.id === 'user.unchanged')[field] = 'unexpected native edit';
      return result;
    };
    assert.equal(await store.setPinned(true), false);
    assert.equal(store.getSnapshot().warning.code, 'scriptLibraryInvalidData');
  });
}

for (const kind of ['pin', 'slot', 'version', 'source', 'selection']) {
  test(`false native ${kind} acknowledgement is rejected rather than reporting success`, async () => {
    const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
    native.controls.onPinChange = (request, commit) => {
      const result = commit(request), target = result.plugins.find(item => item.id === DEFAULT_SCRIPT_ID);
      if (kind === 'pin') { target.isPinned = false; target.pinnedAt = null; target.shortcutSlot = null; }
      if (kind === 'slot') target.shortcutSlot = 2;
      if (kind === 'version') result.version = request.version;
      if (kind === 'source') target.source = 'unexpected native edit';
      if (kind === 'selection') result.selectedId = SCRIPT_PLUGINS[1].id;
      return result;
    };
    assert.equal(await (kind === 'slot' ? store.setShortcutSlot(9) : store.setPinned(true)), false);
    assert.equal(store.getSnapshot().warning.code, 'scriptLibraryInvalidData'); assert.equal(store.getSnapshot().saving, false);
  });
}

test('allowed guard is checked after initial load, dirty flush, queue wait, and synchronous save publication', async () => {
  const initial = libraryPlatformFixture(), loadWait = deferred(); initial.controls.onLoad = () => loadWait.promise;
  const initialStore = initial.createStore(); let allowed = true;
  const loading = initialStore.setPinned(true, undefined, () => allowed); await flushScriptTasks();
  allowed = false; loadWait.resolve(initial.response()); assert.equal(await loading, false); assert.equal(initial.pinChanges.length, 0);
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect(); allowed = true;
  store.setSource('persist original'); const wait = native.deferSave(), pinning = store.setPinned(true, undefined, () => allowed);
  await flushScriptTasks(); allowed = false; wait.resolve(); assert.equal(await pinning, false); assert.equal(native.pinChanges.length, 0);
  allowed = true; const unsubscribe = store.subscribe(() => { if (store.getSnapshot().saving) allowed = false; });
  assert.equal(await store.setPinned(true, undefined, () => allowed), false); unsubscribe(); assert.equal(native.pinChanges.length, 0);
  allowed = true; const pinWait = native.deferPinChange(), first = store.setPinned(true), queued = store.setShortcutSlot(9, undefined, () => allowed);
  await flushScriptTasks(); allowed = false; pinWait.resolve(); assert.equal(await first, true); assert.equal(await queued, false);
  assert.equal(native.pinChanges.length, 1); assert.equal(store.selected().shortcutSlot, 1);
});
