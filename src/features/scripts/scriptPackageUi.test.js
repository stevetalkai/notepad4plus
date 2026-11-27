import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import * as icons from 'lucide-react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as catalog from './scriptCatalog.js';
import * as presentation from './scriptPluginPresentation.js';
import * as groups from './scriptPluginGroups.js';
import * as shortcuts from '../../platform/scriptShortcuts.js';

// Compile and render the production JSX. Labels retain their keys and arguments
// here so the tests also check user text is never treated as a translation key.
const labels = { t: (key, args) => args ? `${key}:${Object.values(args).join('|')}` : key,
  errorMessage: error => `failure:${error.code}` };
async function uiModule(file, imports = {}) {
  const source = await readFile(new URL(file, import.meta.url), 'utf8');
  const compiled = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const modules = { react: { ...React, useEffect() {}, useRef: value => ({ current: value }) },
    'react/jsx-runtime': jsx, 'lucide-react': icons, '../../i18n/zh-Hans.js': labels,
    './scriptCatalog.js': catalog, './scriptPluginPresentation.js': presentation,
    './scriptPluginGroups.js': groups, '../../platform/scriptShortcuts.js': shortcuts, ...imports };
  const module = { exports: {} };
  new vm.Script(compiled.code, { filename: file }).runInNewContext({ module, exports: module.exports,
    require(name) {
      if (name.endsWith('.css')) return {};
      assert.ok(name in modules, `Missing UI fixture module: ${name}`);
      return modules[name];
    } });
  return module.exports;
}
const { ScriptPackageImportDialog } = await uiModule('./ScriptPackageImportDialog.jsx');
const candidate = { fileName: 'incoming.nppscript', name: 'app.save', summary: 'app.cancel',
  categoryRawValue: 'unknown category', schemaVersion: 1, exportedAt: '2026-10-04T12:00:00Z',
  source: Array.from({ length: 20 }, (_, index) => index === 2 ? '' : index === 0 ? '  <script>  ' : `line ${index + 1}`).join('\n') };
const state = { open: true, busy: false, saving: false, candidate, error: null, createdId: null };
const actions = { closePackage() {}, confirmPackage() {} };
const html = (patch = {}) => renderToStaticMarkup(React.createElement(ScriptPackageImportDialog,
  { state: { ...state, ...patch }, actions }));
const tags = (text, tag) => text.match(new RegExp(`<${tag}\\b[^>]*>`, 'g')) ?? [];
const disabled = tag => tag.includes('disabled=""');
function openTree(patch = {}, nextActions = actions) {
  const wrapper = ScriptPackageImportDialog({ state: { ...state, ...patch }, actions: nextActions });
  return wrapper.type(wrapper.props);
}
function find(element, type) {
  if (element?.type === type) return element;
  for (const child of React.Children.toArray(element?.props?.children)) {
    const found = find(child, type);
    if (found) return found;
  }
  return null;
}

test('a closed or absent candidate never displays import confirmation', () => {
  assert.equal(html({ open: false }), ''); assert.equal(html({ candidate: null }), '');
});

test('confirmation shows raw package metadata and exactly the first 14 unmodified source lines in a read-only field', () => {
  const rendered = html(), field = find(openTree(), 'textarea');
  assert.ok(rendered.includes('app.share_package_file_label:incoming.nppscript'));
  assert.ok(rendered.includes('app.share_package_name_label:app.save'));
  assert.ok(rendered.includes('app.share_package_summary_label:app.cancel'));
  assert.equal(field.props.value, `app.share_package_category_label:unknown category\n\n${candidate.source.split('\n').slice(0, 14).join('\n')}`);
  assert.equal(field.props.readOnly, true); assert.equal(field.props.onChange, undefined);
  assert.equal(tags(rendered, 'input').length, 0); assert.ok(rendered.includes('&lt;script&gt;'));
  assert.ok(!rendered.includes('line 15')); assert.ok(!rendered.includes(candidate.exportedAt));
});

test('known category labels are localized and empty summary uses the original dash fallback without trimming user text', () => {
  const category = catalog.SCRIPT_CATEGORIES[0];
  const rendered = html({ candidate: { ...candidate, categoryRawValue: category.id, summary: '' } });
  assert.ok(rendered.includes(`app.share_package_category_label:${category.titleKey}`));
  assert.ok(rendered.includes('app.share_package_summary_label:-'));
  assert.ok(html({ candidate: { ...candidate, summary: '  ' } }).includes('app.share_package_summary_label:  '));
});

test('pending save or native picker disables confirmation and cancel; Escape cannot close the candidate', async () => {
  for (const patch of [{ saving: true }, { busy: true }]) {
    let closeCalls = 0, saveCalls = 0, prevented = 0;
    const nextActions = { closePackage() { closeCalls++; }, confirmPackage() { saveCalls++; } };
    const tree = openTree(patch, nextActions), form = find(tree, 'form');
    assert.ok(tags(html(patch), 'button').every(disabled));
    tree.props.onCancel({ preventDefault() { prevented++; } });
    await form.props.onSubmit({ preventDefault() { prevented++; } });
    assert.equal(closeCalls, 0); assert.equal(saveCalls, 0); assert.equal(prevented, 2);
  }
});

test('an import failure retains all candidate text; saved-copy selection failure retries without creating an editable form', () => {
  for (const patch of [{ error: { code: 'scriptLibraryWrite' } },
    { createdId: 'user.script.saved', error: { code: 'scriptLibrarySelectionWrite' } }]) {
    const rendered = html(patch);
    assert.ok(rendered.includes(`failure:${patch.error.code}`));
    assert.ok(tags(rendered, 'button').every(tag => !disabled(tag)));
    assert.equal(find(openTree(patch), 'textarea').props.value, find(openTree(), 'textarea').props.value);
    assert.equal(tags(rendered, 'input').length, 0);
    assert.ok(rendered.includes(patch.createdId ? 'app.script_library_retry_selection' : 'app.import_action'));
  }
});

test('actual form rejects duplicate confirmation clicks while the first action is pending', async () => {
  let calls = 0, resolve;
  const pending = new Promise(done => { resolve = done; });
  const form = find(openTree({}, { ...actions, confirmPackage() { calls++; return pending; } }), 'form');
  const event = { preventDefault() {} }, first = form.props.onSubmit(event);
  await form.props.onSubmit(event); assert.equal(calls, 1);
  resolve(); await first; await form.props.onSubmit(event); assert.equal(calls, 2);
});

test('actual panel enables import and user export, keeps sharing unavailable, and protects source during package operations', async () => {
  const codeProps = [];
  const { ScriptPanel } = await uiModule('./ScriptPanel.jsx', {
    '../dialogs/useDialogDrag.js': { useDialogDrag: () => ({}) },
    '../search/searchPanelKeyboard.js': { searchPanelWindowAction: () => null },
    './ScriptCodeEditor.jsx': { ScriptCodeEditor: React.forwardRef(function CodeFixture(props, ref) {
      codeProps.push(props); return React.createElement('div');
    }) },
    './ScriptPluginBadge.jsx': { ScriptPluginBadge: () => React.createElement('span') },
    './ScriptLibraryStatus.jsx': { ScriptLibraryStatus: () => null },
    './ScriptGroupedMenu.jsx': await uiModule('./ScriptGroupedMenu.jsx', {
      react: { ...React, useEffect() {}, useLayoutEffect() {} }, 'react-dom': { createPortal: () => null },
      './ScriptPluginBadge.jsx': { ScriptPluginBadge: () => null, ScriptCategoryIcon: () => null } }),
    './ScriptPinControls.jsx': await uiModule('./ScriptPinControls.jsx'),
    './ScriptShareControl.jsx': await uiModule('./ScriptShareControl.jsx'),
    '../ai/ScriptAIControls.jsx': { ScriptAIGuideButton: () => null },
    '../../extensions.js': { contributions: () => [] },
    './ScriptSaveCopyDialog.jsx': { ScriptSaveCopyDialog: () => null },
  });
  function panel(plugin, packages = { busy: false, open: false }) {
    return renderToStaticMarkup(React.createElement(ScriptPanel, {
      state: { open: true, busy: false, selectedPlugin: plugin, selectedId: plugin.id,
        plugins: [plugin], source: plugin.source, library: { ready: true, writable: true }, packages },
      actions: {}, appearance: {},
    }));
  }
  const draft = catalog.SCRIPT_PLUGINS[0], builtIn = catalog.SCRIPT_PLUGINS[1];
  const buttonMarkup = rendered => rendered.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
  const normal = panel(draft), menuButtons = buttonMarkup(normal);
  assert.ok(menuButtons.some(button => button.includes('app.import_script') && !disabled(button)));
  assert.ok(menuButtons.some(button => button.includes('app.export_file') && !disabled(button)));
  const share = tags(normal, 'button').find(tag => tag.includes('aria-label="app.share_script"'));
  assert.ok(disabled(share)); assert.ok(!share.includes('app.script_feature_pending'));
  assert.ok(!buttonMarkup(panel(builtIn)).some(button => button.includes('app.export_file')));
  for (const packages of [{ busy: true, open: false }, { busy: false, open: true }]) {
    const protectedPanel = panel(draft, packages);
    assert.equal(codeProps.at(-1).busy, true);
    assert.ok(tags(protectedPanel, 'button').every(disabled));
    assert.ok(disabled(tags(protectedPanel, 'button').find(tag => tag.includes('script-grouped-trigger'))));
  }
  const notified = panel(draft, { busy: false, open: false,
    notice: { localizationKey: 'app.exported_to_placeholder', params: { fileName: 'mine.nppscript' } } });
  assert.ok(notified.includes('role="status"')); assert.ok(notified.includes('app.exported_to_placeholder:mine.nppscript'));
  const failed = panel(draft, { busy: false, open: false, error: { code: 'scriptPackageRead' } });
  assert.ok(failed.includes('failure:scriptPackageRead'));
  assert.equal((failed.match(/role="alert"/g) ?? []).length, 1);
  assert.ok(!panel(draft, { busy: false, open: true, error: { code: 'scriptPackageRead' } }).includes('failure:scriptPackageRead'));
});
