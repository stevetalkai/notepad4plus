import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SCRIPT_ID, SCRIPT_PLUGINS } from './scriptCatalog.js';
import { getScriptLibraryStore, ScriptLibraryStore } from './ScriptLibraryStore.js';
import { normalizeScriptLibrary } from './scriptLibraryModels.js';
import { scriptPluginName, scriptPluginSummary, trimScriptName, uniqueScriptName } from './scriptPluginPresentation.js';
import { libraryPlatformFixture, libraryUser, testTranslation } from './scriptLibraryTestSupport.js';
import { flushScriptTasks } from './scriptTestSupport.js';

test('window source saves its original script after selection changes and refuses stale or readonly edits', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  const original = store.selected(), other = SCRIPT_PLUGINS.find(item => item.id !== original.id);
  assert.equal(await store.select(other.id), true);
  assert.equal(store.setSourceFor(original.id, 'window code', original.source), true);
  assert.equal(store.getSnapshot().selectedId, other.id);
  assert.equal(store.setSourceFor(original.id, 'stale code', original.source), false);
  const readonly = store.getSnapshot().plugins.find(item => !item.editable);
  assert.equal(store.setSourceFor(readonly.id, 'modified builtin', readonly.source), false);
  assert.equal(await store.flush(), true);
  assert.equal(native.state.plugins.find(item => item.id === original.id).source, 'window code');
});

test('startup loads native selection once and derives editability without trusting UI fields', async () => {
  const native = libraryPlatformFixture();
  native.state.plugins.push(libraryUser()); native.state.selectedId = 'user.script.saved';
  const store = native.createStore();
  await Promise.all([store.connect(), store.connect()]);
  assert.equal(native.loads.length, 1); assert.equal(native.loads[0].locale, 'zh-Hans');
  assert.equal(store.selected().id, 'user.script.saved'); assert.equal(store.selected().editable, true);
  assert.equal(store.getSnapshot().plugins.find(plugin => plugin.kind === 'builtIn').editable, false);
});

test('source is delayed, saved as standard native fields, and uses Apple reference seconds', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  store.setSource('new code');
  assert.equal(store.getSnapshot().dirty, true); assert.equal(native.saves.length, 0);
  assert.equal(await store.flush(), true);
  assert.equal(store.getSnapshot().dirty, false); assert.equal(native.timers.size, 0);
  const plugin = native.saves[0].plugins.find(item => item.id === DEFAULT_SCRIPT_ID);
  assert.equal(plugin.source, 'new code'); assert.equal(plugin.updatedAt, 123);
  assert.equal(Object.hasOwn(plugin, 'editable'), false); assert.equal(Object.hasOwn(plugin, 'sequence'), false);
  assert.equal(Object.hasOwn(plugin, 'nameKey'), false);
});

for (const revert of [false, true]) {
  test(`serial writes retain an edit received during save${revert ? ', including reverting to the old source' : ''}`, async () => {
    const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
    const original = store.selected().source, wait = native.deferSave();
    store.setSource('first'); const saving = store.flush(); await flushScriptTasks();
    const next = revert ? original : 'second'; store.setSource(next);
    assert.equal(store.selected().source, next); wait.resolve();
    assert.equal(await saving, true);
    assert.equal(native.saves.length, 2); assert.equal(native.maxWrites, 1);
    assert.equal(native.state.plugins.find(item => item.id === DEFAULT_SCRIPT_ID).source, next);
    assert.equal(store.selected().source, next); assert.equal(store.getSnapshot().dirty, false);
    await store.flush(); assert.equal(native.timers.size, 0);
  });
}

test('switch flushes the old script first and selection remains unchanged until storage confirms', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  const target = SCRIPT_PLUGINS[1].id, wait = native.deferSave();
  store.setSource('local'); const selected = store.select(target); await flushScriptTasks();
  assert.equal(store.selected().id, DEFAULT_SCRIPT_ID);
  wait.resolve(); assert.equal(await selected, true);
  assert.equal(native.saves[0].selectedId, DEFAULT_SCRIPT_ID);
  assert.equal(native.saves[1].selectedId, target); assert.equal(store.selected().id, target);
  assert.equal(native.state.plugins.find(item => item.id === DEFAULT_SCRIPT_ID).source, 'local');
});

test('a failed source save keeps code dirty and prevents switch or a fake saved copy', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  native.controls.failSave = { code: 'scriptLibraryWrite' }; store.setSource('unsaved');
  assert.equal(await store.select(SCRIPT_PLUGINS[1].id), false);
  assert.equal((await store.saveCopy({ name: 'copy', summary: '' })).ok, false);
  assert.equal(store.selected().id, DEFAULT_SCRIPT_ID); assert.equal(store.selected().source, 'unsaved');
  assert.equal(store.getSnapshot().dirty, true); assert.equal(store.getSnapshot().warning.code, 'scriptLibraryWrite');
  assert.equal(store.getSnapshot().plugins.length, SCRIPT_PLUGINS.length);
});

test('enabling is confirmed after the native write and failures keep the old value', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  const wait = native.deferSave(), changing = store.setEnabled(false); await flushScriptTasks();
  assert.equal(store.selected().isEnabled, true);
  wait.resolve(); assert.equal(await changing, true); assert.equal(store.selected().isEnabled, false);
  native.controls.failSave = { code: 'scriptLibraryWrite' };
  assert.equal(await store.setEnabled(true), false); assert.equal(store.selected().isEnabled, false);
});

test('save copy trims Foundation whitespace and resolves case-insensitive names with -2/-3', async () => {
  const native = libraryPlatformFixture();
  native.state.plugins.push(libraryUser('user.script.one', 'one', { name: '  hello\u200b' }),
    libraryUser('user.script.two', 'two', { name: 'HELLO-2' }));
  const store = native.createStore(); await store.connect();
  const original = store.selected().source;
  const result = await store.saveCopy({ name: '\u0085Hello\u200b', summary: '\u200b\u0085' });
  assert.equal(result.ok, true); assert.equal(result.plugin.name, 'Hello-3');
  assert.equal(result.plugin.category, 'general'); assert.equal(result.plugin.source, original);
  assert.equal(result.plugin.kind, 'user'); assert.equal(result.plugin.isEnabled, true);
  assert.equal(result.plugin.updatedAt, 123); assert.equal(result.plugin.isPinned, false);
  assert.match(result.plugin.id, /^user\.script\.[a-f\d-]+$/);
  assert.equal(result.plugin.summary, 'app.user_saved_script_placeholder:Hello-3');
  assert.equal(store.selected().id, result.plugin.id);
});

test('built-in source stays read-only but can be copied without changing its category or source', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  const id = SCRIPT_PLUGINS[1].id; assert.equal(await store.select(id), true);
  const original = store.selected().source;
  assert.equal(store.setSource('bad'), false);
  const result = await store.saveCopy({ name: 'Builtin copy', summary: ' own description ' });
  assert.equal(result.ok, true); assert.equal(result.plugin.category, 'general');
  assert.equal(result.plugin.summary, 'own description'); assert.equal(result.plugin.source, original);
  assert.equal(native.state.plugins.find(plugin => plugin.id === id).source, original);
});

test('save copy treats composed and combining Unicode names as equal without rewriting the saved spelling', async () => {
  const native = libraryPlatformFixture();
  native.state.plugins.push(libraryUser('user.script.accented', 'source', { name: ' \u00c9\u200b' }));
  const store = native.createStore(); await store.connect();
  const result = await store.saveCopy({ name: '\u0085e\u0301\u200b', summary: 'description' });
  assert.equal(result.ok, true);
  assert.equal(result.plugin.name, 'e\u0301-2');
  assert.equal(native.state.plugins.find(plugin => plugin.id === result.plugin.id).name, 'e\u0301-2');
  assert.notEqual(result.plugin.name, '\u00e9-2');
});

test('empty name is rejected without writing and a failed copy never appears optimistically', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  assert.equal((await store.saveCopy({ name: '\u200b', summary: '' })).ok, false);
  assert.equal(native.saves.length, 0);
  native.controls.failSave = { code: 'scriptLibraryWrite' };
  const result = await store.saveCopy({ name: 'new', summary: '' });
  assert.equal(result.createdId, null); assert.equal(store.getSnapshot().plugins.length, SCRIPT_PLUGINS.length);
  assert.equal(store.selected().id, DEFAULT_SCRIPT_ID);
});

test('selection partial adopts the real manifest/version and retries the same copy without duplication', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  native.controls.onSave = (request, commit) => commit(request, { partial: true });
  const result = await store.saveCopy({ name: 'new', summary: 'summary' });
  assert.equal(result.ok, false); assert.equal(result.committed, true);
  assert.equal(store.getSnapshot().version, native.state.version);
  assert.equal(store.getSnapshot().plugins.length, SCRIPT_PLUGINS.length + 1);
  assert.equal(store.selected().id, DEFAULT_SCRIPT_ID);
  native.controls.onSave = null;
  const retried = await store.saveCopy({ name: 'ignored', summary: '', createdId: result.createdId });
  assert.equal(retried.ok, true); assert.equal(store.selected().id, result.createdId);
  assert.equal(store.getSnapshot().plugins.length, SCRIPT_PLUGINS.length + 1);
});

test('partial source acknowledgement clears only the saved revision while keeping newer edits', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  const wait = native.deferSave();
  native.controls.onSave = async (request, commit) => { await wait.promise; return commit(request, { partial: true }); };
  store.setSource('saved'); const saving = store.flush(); await flushScriptTasks(); store.setSource('newer');
  wait.resolve(); assert.equal(await saving, false);
  assert.equal(store.getSnapshot().version, native.state.version); assert.equal(store.selected().source, 'newer');
  assert.equal(store.getSnapshot().dirty, true);
  native.controls.onSave = null; assert.equal(await store.flush(), true); assert.equal(store.getSnapshot().dirty, false);
});

test('retrying a partial selection reloads the preference identity before using the already saved copy', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  let poisoned = false;
  native.controls.onSave = (request, commit) => {
    if (poisoned) throw { code: 'scriptLibraryUnavailable' };
    const response = commit(request, { partial: true }); poisoned = true; return response;
  };
  const first = await store.saveCopy({ name: 'copy', summary: '' });
  native.controls.onLoad = () => { poisoned = false; return native.response(); };
  native.controls.onSave = (request, commit) => {
    if (poisoned) throw { code: 'scriptLibraryUnavailable' };
    return commit(request);
  };
  const retry = await store.saveCopy({ name: 'copy', summary: '', createdId: first.createdId, proposalId: first.proposalId });
  assert.equal(retry.ok, true); assert.equal(native.loads.length, 2);
  assert.equal(store.selected().id, first.createdId); assert.equal(native.state.plugins.length, SCRIPT_PLUGINS.length + 1);
});

test('uncertain source commit can be confirmed by reload only when the raw loaded source equals the local edit', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  native.controls.onSave = (request, commit) => { commit(request); throw { code: 'scriptLibraryWrite' }; };
  store.setSource('committed but unacknowledged'); assert.equal(await store.flush(), false);
  assert.equal(store.getSnapshot().dirty, true); native.controls.onSave = null;
  assert.equal(await store.retry(), true); assert.equal(store.getSnapshot().dirty, false);
  assert.equal(native.saves.length, 1); assert.equal(store.selected().source, 'committed but unacknowledged');
});

test('a native reply that does not acknowledge the sent source stops instead of looping or claiming a save', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  native.controls.onSave = () => ({ ...native.response(), version: 'unexpected' });
  store.setSource('local'); assert.equal(await store.flush(), false);
  assert.equal(native.saves.length, 1); assert.equal(store.getSnapshot().dirty, true);
  assert.equal(store.getSnapshot().warning.code, 'scriptLibraryInvalidData'); assert.equal(store.selected().source, 'local');
});

test('another warning cannot pretend that a save was committed', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  native.controls.onSave = () => ({ ...native.response(), warning: { code: 'scriptLibraryWrite' } });
  store.setSource('local'); assert.equal(await store.flush(), false);
  assert.equal(store.getSnapshot().version, 'v1'); assert.equal(store.getSnapshot().dirty, true);
});

test('retry never overwrites a different external source after a CAS failure', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  store.setSource('local'); native.state.plugins[0].source = 'external'; native.state.version = 'external-version';
  assert.equal(await store.flush(), false); assert.equal(store.getSnapshot().warning.code, 'scriptLibraryChanged');
  assert.equal(await store.retry(), false); assert.equal(store.getSnapshot().warning.code, 'scriptLibraryConflict');
  assert.equal(store.getSnapshot().writable, false); assert.equal(store.selected().source, 'local');
  assert.equal(store.getSnapshot().dirty, true); assert.equal(native.state.plugins[0].source, 'external');
  assert.equal(await store.flush(), false);
});

test('retry safely adopts unrelated external additions and then saves the unchanged-base local source', async () => {
  const native = libraryPlatformFixture(), store = native.createStore(); await store.connect();
  store.setSource('local'); native.state.plugins.push(libraryUser()); native.state.version = 'external-version';
  assert.equal(await store.flush(), false); assert.equal(await store.retry(), true);
  assert.equal(native.state.plugins[0].source, 'local'); assert.equal(native.state.plugins.some(item => item.id === 'user.script.saved'), true);
});

test('last release flushes and a failed write remains available to a new user of the shared store', async () => {
  const native = libraryPlatformFixture();
  const options = { getLocale: () => 'en', t: testTranslation, saveDelay: 10000 };
  const store = getScriptLibraryStore(native.platform, options); const release = store.retain(); await store.connect();
  native.controls.failSave = { code: 'scriptLibraryWrite' }; store.setSource('kept after unmount'); release();
  await store.flush();
  const remounted = getScriptLibraryStore(native.platform, options);
  assert.equal(remounted, store); assert.equal(remounted.selected().source, 'kept after unmount');
  assert.equal(remounted.getSnapshot().dirty, true); assert.equal(remounted.getSnapshot().warning.code, 'scriptLibraryWrite');
  native.controls.failSave = null; assert.equal(await remounted.retry(), true);
});

test('corrupt or unreadable load retains the fallback draft and permits no fake persistent mutation', async () => {
  const native = libraryPlatformFixture(), store = native.createStore();
  native.controls.onLoad = () => { throw { code: 'scriptLibraryRead' }; };
  assert.equal(await store.connect(), false);
  assert.equal(store.getSnapshot().ready, true); assert.equal(store.getSnapshot().writable, false);
  store.setSource('memory code'); assert.equal(await store.flush(), false);
  assert.equal(store.selected().source, 'memory code'); assert.equal(store.getSnapshot().dirty, true);
  assert.equal(native.saves.length, 0);
});

test('names preserve user text, use translation only for draft/builtins, and keep FEFF', () => {
  const user = libraryUser('user.script.custom', '', { name: 'app.script_draft', summary: 'app.script_draft_summary' });
  const calls = [], t = key => { calls.push(key); return 'localized'; };
  assert.equal(scriptPluginName(user, t), user.name); assert.equal(scriptPluginSummary(user, t), user.summary);
  assert.equal(calls.length, 0); assert.equal(scriptPluginName({ id: DEFAULT_SCRIPT_ID, kind: 'user' }, t), 'localized');
  assert.equal(scriptPluginSummary({ id: SCRIPT_PLUGINS[1].id, kind: 'builtIn' }, t), 'localized');
  assert.equal(trimScriptName('\u0085\u200bX\u200b'), 'X'); assert.equal(trimScriptName('\uFEFFX\uFEFF'), '\uFEFFX\uFEFF');
  assert.equal(uniqueScriptName(' A ', [libraryUser('user.script.a', '', { name: 'a' })], t), 'A-2');
});

test('invalid native responses cannot change storage authority or selection', () => {
  const native = libraryPlatformFixture(), raw = native.response();
  for (const broken of [{ ...raw, selectedId: 'missing' }, { ...raw, version: 7 },
    { ...raw, plugins: [raw.plugins[0], raw.plugins[0]] }, { ...raw, plugins: [{ ...raw.plugins[0], updatedAt: Infinity }] }]) {
    assert.throws(() => normalizeScriptLibrary(broken), error => error.code === 'scriptLibraryInvalidData');
  }
});

test('default browser timer helpers retain their global receiver during scheduling, flush, and last release', async () => {
  const native = libraryPlatformFixture(), originalSet = globalThis.setTimeout, originalClear = globalThis.clearTimeout;
  const timers = new Map(); let next = 0, clears = 0;
  globalThis.setTimeout = function (callback) {
    assert.equal(this, globalThis, 'browser setTimeout must retain its window receiver');
    const id = ++next; timers.set(id, callback); return id;
  };
  globalThis.clearTimeout = function (id) {
    assert.equal(this, globalThis, 'browser clearTimeout must retain its window receiver');
    clears++; timers.delete(id);
  };
  try {
    const store = new ScriptLibraryStore(native.platform, { getLocale: () => 'en', t: testTranslation });
    const release = store.retain(); await store.connect();
    store.setSource('edited'); store.setSource('newer'); assert.equal(timers.size, 1);
    assert.equal(await store.flush(), true); assert.equal(timers.size, 0);
    store.setSource('last'); release(); await store.flush();
    assert.equal(timers.size, 0); assert.ok(clears >= 5);
    assert.equal(native.state.plugins[0].source, 'last');
  } finally { globalThis.setTimeout = originalSet; globalThis.clearTimeout = originalClear; }
});
