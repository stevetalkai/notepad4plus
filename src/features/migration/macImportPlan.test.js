import test from 'node:test';
import assert from 'node:assert/strict';
import { composeScripts, librarySignature, planScripts, scriptPlanHasWork } from './macImportScripts.js';
import { planSettings, settingChanges } from './macImportSettings.js';
import { buildImportPlan, planHasWork } from './macImportPlan.js';
import { categoryLines } from './macImportPresentation.js';
import { DEFAULT_SCRIPT_ID } from '../scripts/scriptCatalog.js';
import { DEFAULT_DRAFT, libraryFixture, mac, macScripts } from './macImportTestSupport.js';
import { normalizeAppearance } from '../layout/appearancePreferences.js';
import { normalizeFocusPreferences } from '../focus/focusPreferences.js';
import { tForLocale } from '../../i18n/zh-Hans.js';

const en = (key, params) => tForLocale('en', key, params);
const uuids = () => { let next = 0; return () => `00000000-0000-4000-8000-00000000000${++next}`; };

test('scripts merge without overwriting: identical skipped, conflicts get new ids and -2 names, pins dropped', () => {
  const library = libraryFixture();
  const plan = planScripts({ library, scripts: macScripts(), selectedId: 'user.script.keep', t: en, uuid: uuids() });
  assert.equal(plan.identical, 1);
  assert.deepEqual(plan.adds.map(({ id, name }) => [id, name]), [
    ['user.script.00000000-0000-4000-8000-000000000001', 'Keep-2'],
    ['user.script.new', 'Same-2'],
    ['user.script.pinned', 'Pinned'],
  ]);
  assert.equal(plan.renamed, 2);
  assert.equal(plan.pinsDropped, 1);
  assert.ok(plan.adds.every(add => add.isPinned === false && add.pinnedAt === null && add.shortcutSlot === null));
  assert.deepEqual([plan.adds[0].category, plan.adds[0].updatedAt, plan.adds[1].isEnabled], ['lineOps', 712.5, false]);
  assert.equal(plan.adds[0].summary, en('app.user_saved_script_placeholder', { name: 'Keep-2' }));
  assert.deepEqual(plan.draft, { action: 'replace', source: 'mac draft' });
  assert.deepEqual(plan.builtins, [{ id: 'builtin.trim-trailing-whitespace', isEnabled: false }]);
  assert.deepEqual(plan.selected, { id: plan.adds[0].id, name: 'Keep-2', kind: 'user' });
  assert.ok(scriptPlanHasWork(plan));

  const onlyScripts = composeScripts(library, plan, { scripts: true });
  assert.equal(onlyScripts.plugins.length, 7);
  assert.equal(onlyScripts.selectedId, DEFAULT_SCRIPT_ID, 'selection is a separate, optional part');
  assert.equal(onlyScripts.plugins.find(item => item.id === 'builtin.trim-trailing-whitespace').isEnabled, true);
  assert.equal(onlyScripts.plugins[0].source, 'mac draft');
  assert.deepEqual(onlyScripts.plugins.slice(1, 4), library.plugins.slice(1), 'existing entries keep every field');

  const all = composeScripts(library, plan, { scripts: true, builtins: true, selected: true });
  assert.equal(all.selectedId, plan.adds[0].id);
  assert.equal(all.plugins[1].isEnabled, false);
  // A second import of the same source changes nothing.
  const again = planScripts({ library: { ...library, plugins: all.plugins, selectedId: all.selectedId },
    scripts: macScripts(), selectedId: 'user.script.keep', t: en, uuid: uuids() });
  assert.deepEqual([again.adds.length, again.identical, again.draft.action, again.builtins.length, again.selected], [0, 4, 'skip', 0, null]);
  assert.equal(scriptPlanHasWork(again), false);
});

test('drafts that already differ are kept and the Mac draft becomes a new script; read-only libraries refuse', () => {
  const library = libraryFixture();
  library.plugins[0] = { ...library.plugins[0], source: 'my edited draft' };
  const plan = planScripts({ library, scripts: { entries: [mac(DEFAULT_SCRIPT_ID, { source: 'mac draft' })] }, t: en, uuid: uuids() });
  assert.deepEqual(plan.draft, { action: 'add' });
  assert.equal(plan.adds[0].name, en('app.mac_import.draft_script_name'));
  const unchangedDefault = planScripts({ library, scripts: { entries: [mac(DEFAULT_SCRIPT_ID, { source: DEFAULT_DRAFT })] }, t: en });
  assert.deepEqual(unchangedDefault.draft, { action: 'skip' });
  const readOnly = buildImportPlan({ source: { label: 'x', formats: [], scripts: macScripts(), ignored: {} },
    current: { library: { ...libraryFixture(), writable: false }, snippets: [], searchHistory: [], tabCapacity: 20, untitledTexts: [] }, t: en, uuid: uuids() });
  const scripts = readOnly.categories.find(category => category.id === 'scripts');
  assert.deepEqual([scripts.available, scripts.selected], [false, false]);
  assert.deepEqual(categoryLines(scripts), [tForLocale(undefined, 'app.mac_import.scripts_read_only')]);
  assert.equal(readOnly.categories.find(category => category.id === 'builtins').available, false);
});

test('the library signature ignores localized labels and dates but sees content, enablement and pins', () => {
  const plugins = libraryFixture().plugins;
  const relabeled = plugins.map(item => item.kind === 'builtIn' || item.id === DEFAULT_SCRIPT_ID
    ? { ...item, name: 'Localized', summary: 'Localized', updatedAt: 99 } : item);
  assert.equal(librarySignature(relabeled), librarySignature([...plugins].reverse()));
  assert.notEqual(librarySignature(plugins.map(item => item.id === 'user.script.keep' ? { ...item, source: 'edited' } : item)), librarySignature(plugins));
  assert.notEqual(librarySignature(plugins.map(item => item.id === 'user.script.keep' ? { ...item, isPinned: true } : item)), librarySignature(plugins));
});

test('settings use the app normalizers, list only differences and skip packs this app lacks', () => {
  const appearance = normalizeAppearance({});
  const focus = normalizeFocusPreferences();
  const values = {
    'editor.fontSize': 99, 'editor.tabSize': 4, 'editor.minimap': true, 'editor.rulers': [100, 80, 100],
    'com.yyl.notePadPlusPlusPlus.activeThemeID': 'nord', selectedIconPackID: 'unknown-pack',
    'minimalMode.backgroundID': 'mist', 'minimalMode.fontSize': 40, 'editor.snapshotRetentionCount': 1,
    sqlTablePreviewEnabled: false, 'notePadPlusPlusPlus.exportWatermark.hideNotice': true,
    'notePadPlusPlusPlus.aiBaseURL': ' \n https://api.deepseek.com \nignored', 'notePadPlusPlusPlus.aiModel': ' deepseek-v4-flash ',
    'notePadPlusPlusPlus.aiTranslateTarget': '   ',
  };
  const ai = { baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.4-mini', translateTarget: 'Chinese (Simplified)' };
  const { items, unchanged } = planSettings({ values, appearance, focus, snapshotRetention: 5, sqlPreview: true,
    watermarkHidden: false, ai });
  const byId = Object.fromEntries(items.map(item => [item.id, item]));
  assert.deepEqual(Object.keys(byId).sort(), ['ai.baseUrl', 'ai.model', 'appearance.fontSize', 'appearance.minimap', 'appearance.rulers',
    'appearance.wordWrap', 'focus.background', 'focus.fontSize', 'snapshots', 'sqlPreview', 'watermark']);
  assert.equal(unchanged, 1, 'tab size already matches');
  assert.equal(byId['appearance.fontSize'].after, 48);
  assert.deepEqual(byId['appearance.rulers'].after, [100, 80]);
  assert.deepEqual([byId['appearance.wordWrap'].after, byId['appearance.wordWrap'].note], [true, 'macDefault']);
  assert.deepEqual(byId['focus.background'].after, { backgroundId: 'mist', usesCustomBackground: false, customBackground: '#FFF7D6' });
  assert.equal(byId['focus.background'].display(byId['focus.background'].after), '#D9F7FF');
  assert.deepEqual([byId['focus.fontSize'].after, byId.snapshots.after], [{ fontSize: 32 }, 3]);
  assert.deepEqual([byId['ai.baseUrl'].after, byId['ai.model'].after], ['https://api.deepseek.com', 'deepseek-v4-flash']);

  byId['appearance.minimap'].selected = false;
  const changes = settingChanges(items);
  assert.deepEqual(changes.appearance.after, { fontSize: 48, rulers: [100, 80], wordWrap: true });
  assert.deepEqual(changes.focus.after, { backgroundId: 'mist', usesCustomBackground: false, customBackground: '#FFF7D6', fontSize: 32 });
  assert.deepEqual(changes.snapshots, { before: 5, after: 3 });
  assert.deepEqual(changes.ai.before, { baseUrl: ai.baseUrl, model: ai.model });
  // Without any preference keys, word wrap is not guessed.
  assert.equal(planSettings({ values: {}, appearance, focus }).items.length, 0);
});

test('snippets, histories, drafts and ignored data build the preview', () => {
  const appearance = normalizeAppearance({});
  const source = { label: 'Library', formats: ['plist(binary)'], problems: [], drafts: [
    { title: 'Open', text: 'already open', savedText: '', isPinned: false }, { title: 'T2', text: 'two', savedText: '', isPinned: true },
    { title: 'T3', text: 'three', savedText: '', isPinned: false }, { title: 'T4', text: 'four', savedText: '', isPinned: false }],
  preferences: { skippedKeys: ['editor.tabSize'], values: {
    'com.yyl.notePadPlusPlusPlus.snippets': [
      { id: '0F8FAD5B-D9CB-469F-A165-70867728950E', name: 'Date', prefix: 'date', content: '$DATE' },
      { id: '7C9E6679-7425-40DE-944B-E07FC1F90AE7', name: 'Sig', prefix: 'sig', content: 'Regards' },
      { id: 'A1A1A1A1-0000-4000-8000-000000000000', name: 'Clash', prefix: 'c', content: 'c' }],
    'notePadPlusPlusPlus.searchHistory': ['a', ' c ', '', ...Array.from({ length: 10 }, (_, index) => `q${index}`)],
    'sample.urlHistory': ['ftp://x.example/a', 'https://b.example/y.json', 'https://a.example/x.json'],
  } }, ignored: { license: 1, pipelines: 5, somethingNew: 2 } };
  const current = { library: null, appearance, focus: normalizeFocusPreferences(), sqlPreview: true, watermarkHidden: false,
    snippets: [{ id: 'aaaaaaaa-0000-4000-8000-000000000000', name: 'Date', prefix: 'date', content: '$DATE' },
      { id: 'a1a1a1a1-0000-4000-8000-000000000000', name: 'Mine', prefix: 'm', content: 'm' }],
    searchHistory: ['b', 'a'], tabCapacity: 2,
    // An extension's list: its own source key, limit, normalizing and title.
    lists: [{ id: 'sampleUrls', sourceKey: 'sample.urlHistory', limit: 5, titleKey: 'app.sample_urls',
      normalize: value => value.startsWith('https://') ? value : null, current: ['https://a.example/x.json'] }], untitledTexts: ['already open'] };
  const plan = buildImportPlan({ source, current, t: en, uuid: () => 'FFFFFFFF-0000-4000-8000-000000000000' });
  const byId = Object.fromEntries(plan.categories.map(category => [category.id, category]));
  assert.deepEqual(byId.snippets.adds.map(({ id, name }) => [id, name]), [
    ['7c9e6679-7425-40de-944b-e07fc1f90ae7', 'Sig'], ['ffffffff-0000-4000-8000-000000000000', 'Clash']]);
  assert.equal(byId.snippets.same, 1);
  assert.deepEqual(byId.searchHistory.after, ['b', 'a', 'c', 'q0', 'q1', 'q2', 'q3', 'q4', 'q5', 'q6']);
  assert.equal(byId.searchHistory.added, 8);
  assert.deepEqual(byId.sampleUrls.after, ['https://a.example/x.json', 'https://b.example/y.json']);
  assert.deepEqual([byId.sampleUrls.list, byId.sampleUrls.titleKey, byId.sampleUrls.added], [true, 'app.sample_urls', 1]);
  assert.deepEqual(plan.categories.map(category => category.id).slice(-3), ['searchHistory', 'sampleUrls', 'drafts']);
  assert.deepEqual([byId.drafts.optional, byId.drafts.selected, byId.drafts.available], [true, false, true]);
  assert.deepEqual([byId.drafts.drafts.map(draft => draft.title), byId.drafts.overflow, byId.drafts.same], [['T2', 'T3'], 1, 1]);
  assert.equal(byId.settings.items.find(item => item.id === 'appearance.wordWrap').after, true);
  assert.deepEqual(plan.ignored, [{ id: 'pipelines', count: 5 }, { id: 'license', count: 1 }]);
  assert.deepEqual(plan.skippedKeys, ['editor.tabSize']);
  assert.ok(planHasWork(plan));
  const same = buildImportPlan({ source: { label: 'x', formats: [], ignored: {}, preferences: { values: {
    'notePadPlusPlusPlus.searchHistory': ['a'] } } }, current: { ...current, searchHistory: ['a'] }, t: en });
  assert.deepEqual(same.categories.map(category => [category.id, category.available]), [['settings', true], ['searchHistory', false]]);
});
