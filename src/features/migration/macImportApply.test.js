import test from 'node:test';
import assert from 'node:assert/strict';
import { MacImportController } from './MacImportController.js';
import { libraryFixture, macScripts } from './macImportTestSupport.js';
import { DEFAULT_SCRIPT_ID } from '../scripts/scriptCatalog.js';
import { normalizeAppearance } from '../layout/appearancePreferences.js';
import { normalizeFocusPreferences } from '../focus/focusPreferences.js';
import { tForLocale } from '../../i18n/zh-Hans.js';

const en = (key, params) => tForLocale('en', key, params);

function source() {
  return { label: 'Library', formats: ['plist(binary)', 'script-plugins(array)', 'open-tabs-session(object)'], problems: [],
    scripts: macScripts(), drafts: [{ title: 'Untitled-3', text: 'mac draft text', savedText: '', isPinned: false }],
    ignored: { pipelines: 3 },
    preferences: { skippedKeys: [], values: {
      'editor.fontSize': 18, 'notePadPlusPlusPlus.wordWrapEnabled': true, 'minimalMode.fontSize': 20,
      'editor.snapshotRetentionCount': 7, sqlTablePreviewEnabled: false, 'notePadPlusPlusPlus.exportWatermark.hideNotice': true,
      'notePadPlusPlusPlus.aiModel': 'deepseek-v4-flash', 'notePadPlusPlusPlus.searchHistory': ['mac query'],
      'sample.urlHistory': [' https://mac.example/a.json '],
      'com.yyl.notePadPlusPlusPlus.snippets': [{ id: '7C9E6679-7425-40DE-944B-E07FC1F90AE7', name: 'Sig', prefix: 'sig', content: 'Regards' }],
    } } };
}

function fixture({ failBackup = false, failRetention = false } = {}) {
  const state = { library: libraryFixture(), appearance: normalizeAppearance({}), focus: normalizeFocusPreferences(),
    snippets: [], search: ['local'], urls: [], sql: true, watermark: false, retention: 5,
    ai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.4-mini', translateTarget: 'Chinese (Simplified)' }, opened: [] };
  const backups = [], finished = [], dialogs = [];
  let versions = 1;
  const sampleList = { id: 'sampleUrls', sourceKey: 'sample.urlHistory', limit: 5, normalize: value => value.trim(),
    titleKey: 'app.sample_urls', get: () => state.urls, set: async list => { state.urls = list; return true; } };
  const targets = {
    scripts: {
      state: async () => state.library,
      replace: async ({ plugins, selectedId, version, matches = () => true }) => {
        if (version !== undefined && version !== state.library.version || !matches(state.library.plugins)) {
          return { ok: false, changed: true, error: { code: 'scriptLibraryChanged' } };
        }
        state.library = { ...state.library, plugins, version: `v${++versions}`,
          selectedId: typeof selectedId === 'function' ? selectedId(state.library.selectedId) : selectedId };
        return { ok: true };
      },
    },
    snippets: { list: () => state.snippets, add: entry => { state.snippets = [...state.snippets, entry]; return true; },
      remove: id => { state.snippets = state.snippets.filter(snippet => snippet.id !== id); return true; } },
    appearance: { get: () => state.appearance, set: patch => { state.appearance = { ...state.appearance, ...patch }; } },
    focus: { get: () => state.focus, set: patch => { state.focus = { ...state.focus, ...patch }; } },
    searchHistory: { get: () => state.search, set: list => { state.search = list; return true; } },
    // A history list added by an extension.
    lists: () => [sampleList],
    list: id => id === sampleList.id ? sampleList : undefined,
    sqlPreview: { get: () => state.sql, set: value => { state.sql = value; } },
    watermark: { get: () => state.watermark, set: value => { state.watermark = value; return true; } },
    snapshots: { get: async () => state.retention, set: async value => {
      if (failRetention) throw { code: 'snapshotSettings', detail: 'invalid preferences file' };
      state.retention = value;
    } },
    ai: { get: async () => state.ai, set: async patch => { state.ai = { ...state.ai, ...patch }; } },
    drafts: { state: () => ({ tabCapacity: 19, untitledTexts: [] }), open: async drafts => { state.opened.push(...drafts); return true; } },
  };
  const platform = {
    pickMacImportSource: async ({ kind, locale }) => { assert.deepEqual([kind, locale], ['folder', 'en']); return source(); },
    writeMacImportBackup: async record => {
      if (failBackup) throw { code: 'macImportBackupInvalid', detail: 'disk full' };
      backups.push(JSON.parse(JSON.stringify(record)));
      return { id: '20261006-083000-abcd' };
    },
    readMacImportBackup: async () => backups.length && !finished.length
      ? { id: '20261006-083000-abcd', createdAt: '2026-10-06T08:30:00Z', record: backups.at(-1) } : null,
    finishMacImportUndo: async id => { finished.push(id); },
  };
  const controller = new MacImportController({ platform, targets, translate: en, getLocale: () => 'en',
    show: async dialog => { dialogs.push(dialog); return 'ok'; }, uuid: () => '00000000-0000-4000-8000-000000000009' });
  return { controller, state, backups, finished, dialogs };
}

test('the import previews, records the undo data first and applies each chosen category live', async () => {
  const f = fixture();
  await f.controller.open();
  assert.deepEqual([f.controller.getSnapshot().open, f.controller.getSnapshot().lastImport], [true, null]);
  await f.controller.pick('folder');
  const { plan } = f.controller.getSnapshot();
  assert.equal(f.controller.getSnapshot().step, 'preview');
  assert.deepEqual(plan.categories.map(({ id, selected }) => [id, selected]), [['scripts', true], ['builtins', false],
    ['snippets', true], ['settings', true], ['searchHistory', true], ['sampleUrls', true], ['drafts', false]]);
  assert.equal(f.backups.length, 0, 'reading and previewing write nothing');
  f.controller.toggleCategory('drafts');
  f.controller.toggleItem('appearance.wordWrap');
  await f.controller.apply();
  const snapshot = f.controller.getSnapshot();
  assert.equal(snapshot.step, 'result');
  assert.deepEqual(snapshot.results.map(({ id, status }) => [id, status]), [['scripts', 'applied'], ['snippets', 'applied'],
    ['appearance', 'applied'], ['focus', 'applied'], ['snapshots', 'applied'], ['sqlPreview', 'applied'], ['watermark', 'applied'],
    ['ai', 'applied'], ['searchHistory', 'applied'], ['sampleUrls', 'applied'], ['drafts', 'applied']]);
  assert.equal(f.backups.length, 1);
  assert.deepEqual(f.backups[0].categories.appearance, { before: { fontSize: 14 }, after: { fontSize: 18 } }, 'unticked word wrap stays out');
  assert.deepEqual(f.backups[0].categories.scripts.before.plugins, libraryFixture().plugins);
  assert.equal(f.state.library.plugins.length, 7);
  assert.equal(f.state.library.plugins.find(item => item.id === DEFAULT_SCRIPT_ID).source, 'mac draft');
  assert.equal(f.state.library.plugins.find(item => item.id === 'builtin.trim-trailing-whitespace').isEnabled, true, 'optional part not chosen');
  assert.deepEqual([f.state.appearance.fontSize, f.state.appearance.wordWrap, f.state.focus.fontSize], [18, false, 20]);
  assert.deepEqual([f.state.retention, f.state.sql, f.state.watermark, f.state.ai.model], [7, false, true, 'deepseek-v4-flash']);
  assert.deepEqual([f.state.search, f.state.urls], [['local', 'mac query'], ['https://mac.example/a.json']]);
  assert.deepEqual(f.state.snippets.map(snippet => snippet.id), ['7c9e6679-7425-40de-944b-e07fc1f90ae7']);
  assert.deepEqual(f.state.opened.map(draft => draft.title), ['Untitled-3']);
  assert.equal(snapshot.lastImport.id, '20261006-083000-abcd');
});

test('undo restores only values that still equal the import and leaves later edits and tabs alone', async () => {
  const f = fixture();
  await f.controller.open();
  await f.controller.pick('folder');
  await f.controller.apply();
  f.state.appearance = { ...f.state.appearance, fontSize: 22 };
  f.state.search = ['typed later', ...f.state.search];
  await f.controller.undo();
  assert.equal(f.dialogs[0].message, en('app.mac_import.undo_confirm'));
  const { step, undoResults } = f.controller.getSnapshot();
  assert.equal(step, 'undone');
  assert.deepEqual(Object.fromEntries(undoResults.map(({ id, status }) => [id, status])), { scripts: 'restored', snippets: 'restored',
    appearance: 'partial', focus: 'restored', snapshots: 'restored', sqlPreview: 'restored', watermark: 'restored', ai: 'restored',
    searchHistory: 'changed', sampleUrls: 'restored' });
  assert.deepEqual(f.state.library.plugins, libraryFixture().plugins);
  assert.equal(f.state.library.selectedId, DEFAULT_SCRIPT_ID);
  assert.deepEqual([f.state.appearance.fontSize, f.state.appearance.wordWrap, f.state.focus.fontSize, f.state.retention,
    f.state.sql, f.state.watermark], [22, false, 16, 5, true, false], 'the later font-size edit is kept, word wrap restored');
  assert.deepEqual([f.state.ai.model, f.state.urls, f.state.snippets], ['gpt-5.4-mini', [], []]);
  assert.deepEqual(f.state.search, ['typed later', 'local', 'mac query']);
  assert.deepEqual(f.finished, ['20261006-083000-abcd']);
  // A second undo finds nothing left to undo.
  await f.controller.undo();
  assert.match(f.controller.getSnapshot().error, new RegExp(tForLocale(undefined, 'app.error.macImportNothingToUndo')));
});

test('scripts edited after the import are kept by undo', async () => {
  const f = fixture();
  await f.controller.open();
  await f.controller.pick('folder');
  await f.controller.apply();
  f.state.library = { ...f.state.library, plugins: f.state.library.plugins.map(item => item.id === 'user.script.pinned'
    ? { ...item, source: 'edited after import' } : item) };
  await f.controller.undo();
  assert.equal(f.controller.getSnapshot().undoResults.find(result => result.id === 'scripts').status, 'changed');
  assert.equal(f.state.library.plugins.length, 7);
});

test('a failed undo record imports nothing; one failed category does not stop the others', async () => {
  const blocked = fixture({ failBackup: true });
  await blocked.controller.open();
  await blocked.controller.pick('folder');
  await blocked.controller.apply();
  assert.equal(blocked.controller.getSnapshot().step, 'preview');
  assert.match(blocked.controller.getSnapshot().error, /^Could not save the undo record, so nothing was imported: /);
  assert.deepEqual([blocked.state.library.version, blocked.state.appearance.fontSize, blocked.state.search], ['v1', 14, ['local']]);

  const partial = fixture({ failRetention: true });
  await partial.controller.open();
  await partial.controller.pick('folder');
  await partial.controller.apply();
  const results = partial.controller.getSnapshot().results;
  assert.deepEqual(results.find(result => result.id === 'snapshots'),
    { id: 'snapshots', status: 'failed', error: { code: 'snapshotSettings', detail: 'invalid preferences file' } });
  assert.ok(results.filter(result => result.id !== 'snapshots').every(result => result.status === 'applied'));
  assert.equal(partial.state.retention, 5);
});

test('a cancelled picker returns to the first step and a changed library refuses the stale plan', async () => {
  const f = fixture();
  f.controller.platform.pickMacImportSource = async () => null;
  await f.controller.open();
  await f.controller.pick('folder');
  assert.deepEqual([f.controller.getSnapshot().step, f.controller.getSnapshot().plan], ['choose', null]);
  const stale = fixture();
  await stale.controller.open();
  await stale.controller.pick('folder');
  stale.state.library = { ...stale.state.library, version: 'v-other' };
  await stale.controller.apply();
  const result = stale.controller.getSnapshot().results.find(item => item.id === 'scripts');
  assert.deepEqual([result.status, result.error.code], ['failed', 'scriptLibraryChanged']);
  stale.controller.close();
  assert.equal(stale.controller.getSnapshot().open, false);
});
