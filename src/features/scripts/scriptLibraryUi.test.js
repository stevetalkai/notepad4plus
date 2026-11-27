import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import * as icons from 'lucide-react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as i18n from '../../i18n/zh-Hans.js';
import * as presentation from './scriptPluginPresentation.js';
import * as groups from './scriptPluginGroups.js';
import * as shortcuts from '../../platform/scriptShortcuts.js';
import { SCRIPT_PLUGINS, SCRIPT_CATEGORIES, DEFAULT_SCRIPT_ID } from './scriptCatalog.js';
import { ScriptLibraryStore } from './ScriptLibraryStore.js';

// Render the actual JSX modules with React. This verifies emitted controls;
// dialog effects and browser interaction remain part of the real-page checks.
async function uiModule(file, imports = {}) {
  const source = await readFile(new URL(file, import.meta.url), 'utf8');
  const compiled = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const modules = { react: React, 'react/jsx-runtime': jsx, 'lucide-react': icons,
    '../../i18n/zh-Hans.js': i18n, './scriptPluginPresentation.js': presentation,
    './scriptPluginGroups.js': groups, '../../platform/scriptShortcuts.js': shortcuts, ...imports };
  const module = { exports: {} };
  new vm.Script(compiled.code, { filename: file }).runInNewContext({ module, exports: module.exports,
    require(name) {
      if (name.endsWith('.css')) return {};
      if (!(name in modules)) throw new Error(`Missing UI fixture module: ${name}`);
      return modules[name];
    } });
  return module.exports;
}

const { ScriptSaveCopyDialog } = await uiModule('./ScriptSaveCopyDialog.jsx');
const actions = { closeSaveCopy() {}, setSaveName() {}, setSaveSummary() {}, saveCopy() {} };
const defaultForm = { open: true, name: 'app.save', summary: '用户原文说明', saving: false, error: null, createdId: null };
function formHtml(patch = {}, library = { ready: true, writable: true }) {
  return renderToStaticMarkup(React.createElement(ScriptSaveCopyDialog,
    { state: { ...defaultForm, ...patch }, actions, library, editable: false }));
}
const tags = (html, tag) => html.match(new RegExp(`<${tag}\\b[^>]*>`, 'g')) ?? [];
const disabled = tag => tag.includes('disabled=""');

test('a closed copy form renders nothing; pending save disables both fields, cancel and submit', () => {
  assert.equal(formHtml({ open: false }), '');
  const html = formHtml({ saving: true });
  assert.equal(tags(html, 'input').length, 2);
  assert.ok(tags(html, 'input').every(disabled));
  assert.ok(tags(html, 'button').every(disabled));
  assert.ok(html.includes(i18n.t('app.script_library_saving')));
  assert.ok(html.includes('value="app.save"'));
  assert.ok(html.includes('value="用户原文说明"'));
});

test('a saved copy with failed selection retains frozen fields and offers selection retry without disabling cancel', () => {
  const html = formHtml({ createdId: 'user.script.created', error: { code: 'scriptLibrarySelectionWrite' } });
  assert.ok(tags(html, 'input').every(disabled));
  assert.ok(tags(html, 'button').every(tag => !disabled(tag)));
  assert.ok(html.includes('value="app.save"'));
  assert.ok(html.includes('value="用户原文说明"'));
  assert.ok(html.includes(i18n.t('app.script_library_retry_selection')));
  assert.ok(html.includes(i18n.errorMessage({ code: 'scriptLibrarySelectionWrite' })));
});

test('a failed write keeps editable name and summary, shows the error and leaves a save retry available', () => {
  const html = formHtml({ error: { code: 'scriptLibraryWrite' } });
  assert.ok(tags(html, 'input').every(tag => !disabled(tag)));
  assert.ok(tags(html, 'button').every(tag => !disabled(tag)));
  assert.ok(html.includes('value="app.save"'));
  assert.ok(html.includes('value="用户原文说明"'));
  assert.ok(html.includes('role="alert"'));
  assert.ok(html.includes(i18n.errorMessage({ code: 'scriptLibraryWrite' })));
});

test('submit waits for a ready writable library and trims Foundation whitespace while retaining FEFF', () => {
  for (const library of [{ ready: false, writable: true }, { ready: true, writable: false }]) {
    const buttons = tags(formHtml({}, library), 'button');
    assert.equal(buttons.filter(disabled).length, 1);
    assert.ok(disabled(buttons.find(tag => tag.includes('type="submit"'))));
  }
  assert.ok(disabled(tags(formHtml({ name: '\u0085\u200B' }), 'button').find(tag => tag.includes('type="submit"'))));
  assert.equal(tags(formHtml({ name: ' \uFEFF ' }), 'button').filter(disabled).length, 0);
});

async function libraryFixture() {
  const plugins = SCRIPT_PLUGINS.map(plugin => ({ id: plugin.id, name: plugin.nameKey, summary: plugin.summaryKey,
    source: plugin.source, isEnabled: true, kind: plugin.editable ? 'user' : 'builtIn', category: plugin.category,
    updatedAt: 1, isPinned: false, pinnedAt: null, shortcutSlot: null }));
  plugins[1].isEnabled = false;
  plugins.push({ id: 'user.script.raw-name', name: 'app.save', summary: 'app.cancel', source: 'function run(ctx) {return ctx;}',
    isEnabled: false, kind: 'user', category: 'general', updatedAt: 1, isPinned: false, pinnedAt: null, shortcutSlot: null });
  const store = new ScriptLibraryStore({ loadScriptLibrary: async () => ({ plugins, selectedId: DEFAULT_SCRIPT_ID,
    version: 'ui-fixture', writable: true, warning: null }) }, { t: i18n.t, getLocale: () => 'en' });
  assert.equal(store.getSnapshot().ready, false);
  assert.equal(groups.scriptPluginGroups(store.getSnapshot().plugins)[0].id, 'user');
  await store.connect();
  return store.getSnapshot();
}

test('actual library DTO groups keep draft first, raw user names, all seven builtin categories and disabled scripts', async () => {
  const library = await libraryFixture(), sections = groups.scriptPluginGroups(library.plugins);
  assert.deepEqual(sections.map(section => section.id), ['user', ...SCRIPT_CATEGORIES.map(category => category.id)]);
  assert.equal(sections[0].plugins[0].id, DEFAULT_SCRIPT_ID);
  assert.equal(sections[0].plugins[1].id, 'user.script.raw-name');
  assert.equal(presentation.scriptPluginName(sections[0].plugins[1], i18n.t), 'app.save');
  assert.equal(presentation.scriptPluginSummary(sections[0].plugins[1], i18n.t), 'app.cancel');
  assert.equal(sections.reduce((count, section) => count + section.plugins.length, 0), 48);
  assert.equal(sections.flatMap(section => section.plugins).filter(plugin => !plugin.isEnabled).length, 2);
});

test('actual list JSX displays users before builtins and disables only disabled rows; without a document no row runs', async () => {
  const library = await libraryFixture();
  const badge = await uiModule('./ScriptPluginBadge.jsx');
  const status = await uiModule('./ScriptLibraryStatus.jsx');
  const { ScriptListPopover } = await uiModule('./ScriptListPopover.jsx', {
    '../icons/PackIcon.jsx': { PackIcon: () => React.createElement('span', { 'aria-hidden': true }) },
    './ScriptPluginBadge.jsx': badge, './ScriptLibraryStatus.jsx': status,
  });
  const props = { state: { ...library, library, open: true, busy: false }, canRunDocument: true, disabled: false,
    actions: { openList() {}, closeList() {}, runPlugin() {}, retryLibrary() {} } };
  const html = renderToStaticMarkup(React.createElement(ScriptListPopover, props));
  const rows = tags(html, 'button').filter(tag => tag.includes('role="menuitem"'));
  assert.equal(rows.length, 48); assert.equal(rows.filter(disabled).length, 2);
  assert.ok(html.indexOf(i18n.t('app.script_draft')) < html.indexOf('<span class="script-list-name">app.save</span>'));
  assert.ok(html.indexOf('<span class="script-list-name">app.save</span>') < html.indexOf(i18n.t('app.trim_trailing_whitespace')));
  assert.ok(html.includes('title="app.cancel"'));
  const withoutDocument = renderToStaticMarkup(React.createElement(ScriptListPopover, { ...props, canRunDocument: false }));
  assert.ok(tags(withoutDocument, 'button').filter(tag => tag.includes('role="menuitem"')).every(disabled));
});

test('actual panel keeps the initial editable draft read-only until library loading ends, but accepts editing during saves', async () => {
  const codeProps = [];
  const { ScriptPanel } = await uiModule('./ScriptPanel.jsx', {
    '../dialogs/useDialogDrag.js': { useDialogDrag: () => ({}) },
    '../search/searchPanelKeyboard.js': { searchPanelWindowAction: () => null },
    './ScriptCodeEditor.jsx': { ScriptCodeEditor: React.forwardRef(function CodeFixture(props, ref) {
      codeProps.push(props);
      return React.createElement('div', { 'data-readonly': !props.editable });
    }) },
    './ScriptPluginBadge.jsx': await uiModule('./ScriptPluginBadge.jsx'),
    './ScriptLibraryStatus.jsx': await uiModule('./ScriptLibraryStatus.jsx'),
    './ScriptGroupedMenu.jsx': await uiModule('./ScriptGroupedMenu.jsx', {
      // Effects never run in static markup; avoid React's server useLayoutEffect warning.
      react: { ...React, useLayoutEffect() {} },
      'react-dom': { createPortal: () => null }, './ScriptPluginBadge.jsx': await uiModule('./ScriptPluginBadge.jsx') }),
    './ScriptSaveCopyDialog.jsx': { ScriptSaveCopyDialog },
    './ScriptPinControls.jsx': await uiModule('./ScriptPinControls.jsx'),
    './ScriptShareControl.jsx': await uiModule('./ScriptShareControl.jsx'),
    '../ai/ScriptAIControls.jsx': { ScriptAIGuideButton: () => null },
    '../../extensions.js': { contributions: () => [] },
  });
  const store = new ScriptLibraryStore({}, { t: i18n.t, getLocale: () => 'en' });
  const initial = store.getSnapshot(), selectedPlugin = store.selected();
  assert.equal(initial.ready, false); assert.equal(selectedPlugin.editable, true);
  for (const [library, editable] of [[initial, false],
    [{ ...initial, ready: true }, true], [{ ...initial, ready: true, saving: true }, true]]) {
    const html = renderToStaticMarkup(React.createElement(ScriptPanel, {
      state: { open: true, busy: false, plugins: library.plugins, selectedId: library.selectedId,
        selectedPlugin, source: selectedPlugin.source, library, saveCopy: { open: false } },
      actions: {}, appearance: {},
    }));
    assert.equal(codeProps.at(-1).editable, editable);
    assert.equal(codeProps.at(-1).busy, false);
    assert.ok(html.includes(`data-readonly="${!editable}"`));
    const format = tags(html, 'button').find(tag => tag.includes(`title="${i18n.t('app.format_document')}"`));
    assert.ok(format); assert.equal(disabled(format), !editable);
    // The selector is the grouped menu trigger (categories fold into submenus), not a flat <select>.
    const selector = tags(html, 'button').find(tag => tag.includes('script-grouped-trigger'));
    assert.ok(selector?.includes('aria-haspopup="menu"'));
    assert.equal(disabled(selector), !library.ready);
  }
});
