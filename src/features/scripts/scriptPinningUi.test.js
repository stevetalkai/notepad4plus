import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import * as icons from 'lucide-react';
import * as graphemes from 'unicode-segmenter/grapheme';
import { renderToStaticMarkup } from 'react-dom/server';
import * as presentation from './scriptPluginPresentation.js';
import * as groups from './scriptPluginGroups.js';
import * as shortcuts from '../../platform/scriptShortcuts.js';

// Render production JSX, retaining resource keys/arguments to distinguish user
// names from translated labels. Native dialog effects need real-page checks.
const labels = { t: (key, args) => args ? `${key}:${Object.values(args).join('|')}` : key };
async function uiModule(file, imports = {}) {
  const source = await readFile(new URL(file, import.meta.url), 'utf8');
  const compiled = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const modules = { react: { ...React, useEffect() {}, useRef: value => ({ current: value }) },
    'react/jsx-runtime': jsx, 'lucide-react': icons, 'unicode-segmenter/grapheme': graphemes,
    '../../i18n/zh-Hans.js': labels, './scriptPluginPresentation.js': presentation,
    './scriptPluginGroups.js': groups, '../../platform/scriptShortcuts.js': shortcuts,
    '../icons/PackIcon.jsx': { PackIcon: props => React.createElement('span',
      { 'data-icon-key': props.iconKey, 'data-icon-pack': props.packId, 'aria-hidden': true }) }, ...imports };
  const module = { exports: {} };
  new vm.Script(compiled.code, { filename: file }).runInNewContext({ module, exports: module.exports,
    require(name) { if (name.endsWith('.css')) return {};
      assert.ok(name in modules, `Missing UI fixture module: ${name}`); return modules[name]; } });
  return module.exports;
}
const { ScriptPinControls } = await uiModule('./ScriptPinControls.jsx');
const { ScriptPinnedToolbar } = await uiModule('./ScriptPinnedToolbar.jsx');
const { ScriptPinnedRunDialog } = await uiModule('./ScriptPinnedRunDialog.jsx');
const plugin = { id: 'user.script.raw', name: 'app.save', kind: 'user', isEnabled: false,
  isPinned: false, shortcutSlot: null };
const state = { selectedPlugin: plugin, library: { ready: true, writable: true, saving: false },
  busy: false, packages: { open: false, busy: false }, pinLimit: 1 };
const calls = [];
const actions = { setPinned: value => calls.push(['pin', value]), setShortcutSlot: value => calls.push(['slot', value]) };
const render = (Component, props) => renderToStaticMarkup(React.createElement(Component, props));
const tags = (text, tag) => text.match(new RegExp(`<${tag}\\b[^>]*>`, 'g')) ?? [];
const disabled = tag => tag.includes('disabled=""');
function find(element, type) {
  if (element?.type === type) return element;
  for (const child of React.Children.toArray(element?.props?.children)) {
    const found = find(child, type); if (found) return found;
  }
  return null;
}
function controls(patch = {}, platform = 'Linux') {
  return ScriptPinControls({ state: { ...state, ...patch }, actions, platform });
}

test('disabled scripts remain pinnable; slots stay disabled until pinned, including at the native pin limit', () => {
  const html = render(ScriptPinControls, { state, actions, platform: 'Linux' });
  assert.equal(disabled(tags(html, 'input')[0]), false);
  assert.ok(disabled(tags(html, 'select')[0])); assert.equal(tags(html, 'option').length, 10);
  calls.length = 0;
  find(controls(), 'input').props.onChange({ target: { checked: true } });
  find(controls(), 'select').props.onChange({ target: { value: '2' } });
  assert.deepEqual(calls, [['pin', true]]);
  assert.ok(!html.includes('app.script_pinned_to_toolbar_hint'));
});

test('pinned slots display none and 1–9 with platform modifiers and dispatch numbers or null', () => {
  const patch = { selectedPlugin: { ...plugin, isPinned: true, shortcutSlot: 3 } };
  const props = { state: { ...state, ...patch }, actions };
  const linux = render(ScriptPinControls, { ...props, platform: 'Linux' });
  const mac = render(ScriptPinControls, { ...props, platform: 'MacIntel' });
  assert.ok(linux.includes('Ctrl+Alt+9')); assert.ok(mac.includes('⌘⌥9'));
  assert.ok(linux.includes('<option value="3" selected="">'));
  assert.ok(linux.includes('app.script_pinned_to_toolbar_hint'));
  assert.equal(disabled(tags(linux, 'select')[0]), false);
  calls.length = 0;
  const select = find(controls(patch), 'select');
  select.props.onChange({ target: { value: '9' } });
  select.props.onChange({ target: { value: 'none' } });
  assert.deepEqual(calls, [['slot', 9], ['slot', null]]);
});

test('loading, read-only, saving, running and package operations disable and guard both inputs', () => {
  const pinned = { ...plugin, isPinned: true };
  for (const patch of [{ library: { ...state.library, ready: false } },
    { library: { ...state.library, writable: false } }, { library: { ...state.library, saving: true } },
    { busy: true }, { demoProtected: true }, { packages: { busy: true } }, { packages: { open: true } }]) {
    const next = { ...state, ...patch, selectedPlugin: pinned };
    const html = render(ScriptPinControls, { state: next, actions });
    assert.ok(disabled(tags(html, 'input')[0])); assert.ok(disabled(tags(html, 'select')[0]));
    calls.length = 0;
    const tree = ScriptPinControls({ state: next, actions });
    find(tree, 'input').props.onChange({ target: { checked: false } });
    find(tree, 'select').props.onChange({ target: { value: '4' } });
    assert.equal(calls.length, 0);
  }
});

test('zero capacity rejects new pins while allowing removal of an existing pin', () => {
  const noPin = render(ScriptPinControls, { state: { ...state, pinLimit: 0 }, actions });
  assert.ok(disabled(tags(noPin, 'input')[0]));
  assert.ok(noPin.includes('app.pinned_scripts_limit_reached_placeholder:0'));
  const oldPin = render(ScriptPinControls, { state: { ...state, pinLimit: 0,
    selectedPlugin: { ...plugin, isPinned: true } }, actions });
  assert.equal(disabled(tags(oldPin, 'input')[0]), false);
});

test('toolbar preserves supplied order, raw names and complete characters and requests confirmation without running', () => {
  const plugins = [{ ...plugin, id: 'emoji', name: ' 🧑🏽‍💻e\u0301尾 ', isEnabled: true },
    { ...plugin, id: 'empty-name', name: '\u0085\u200B', isEnabled: true }, plugin];
  const run = [];
  const props = { plugins, disabled: false, onRun: id => run.push(id), iconPackId: 'selected-pack', selectedId: 'emoji' };
  const html = render(ScriptPinnedToolbar, props);
  assert.ok(html.includes('<span>🧑🏽‍💻é</span>')); assert.ok(html.includes('<span>em</span>'));
  assert.ok(html.includes('app.run_script_placeholder: 🧑🏽‍💻é尾 '));
  assert.ok(html.includes('app.run_script_placeholder:app.save'));
  assert.ok(html.includes('data-icon-key="pin"')); assert.ok(html.includes('data-icon-pack="selected-pack"'));
  assert.ok(tags(html, 'button')[0].includes('is-selected'));
  assert.deepEqual(tags(html, 'button').map(disabled), [false, false, true]);
  const tree = ScriptPinnedToolbar(props);
  tree[0].props.onClick(); tree[2].props.onClick(); assert.deepEqual(run, ['emoji']);
  ScriptPinnedToolbar({ ...props, disabled: true })[0].props.onClick(); assert.deepEqual(run, ['emoji']);
});

function dialogTree(nextState, nextActions) {
  const wrapper = ScriptPinnedRunDialog({ state: nextState, actions: nextActions });
  return wrapper ? wrapper.type(wrapper.props) : null;
}
test('confirmation only displays source title/message and run/cancel, without summary or internal target', () => {
  assert.equal(render(ScriptPinnedRunDialog, { state: { open: false } }), '');
  const next = { open: true, name: 'app.save', summary: 'internal-summary', targetLabel: 'internal-target' };
  const html = render(ScriptPinnedRunDialog, { state: next, actions: {} });
  assert.ok(html.includes('app.confirm_run_script_placeholder:app.save'));
  assert.ok(html.includes('app.confirm_run_pinned_script_message_placeholder:app.save'));
  assert.ok(!html.includes('internal-summary')); assert.ok(!html.includes('internal-target'));
  assert.equal(tags(html, 'button').length, 2);
});

test('cancel and Escape never run; pending submit prevents duplicate execution and closing', async () => {
  let close = 0, run = 0, release;
  const nextActions = { closePinnedRun: () => close++, confirmPinnedRun: () => {
    run++; return new Promise(resolve => { release = resolve; }); } };
  const tree = dialogTree({ open: true, name: 'name', busy: false }, nextActions);
  const cancel = find(tree, 'button'), form = find(tree, 'form');
  const event = { preventDefault() {} };
  cancel.props.onClick(); tree.props.onCancel(event); assert.equal(close, 2); assert.equal(run, 0);
  const pending = form.props.onSubmit(event);
  await form.props.onSubmit(event); cancel.props.onClick(); tree.props.onCancel(event);
  assert.equal(run, 1); assert.equal(close, 2);
  release(); await pending;
  cancel.props.onClick(); assert.equal(close, 3);
  const busy = dialogTree({ open: true, name: 'name', busy: true }, nextActions);
  busy.props.onCancel(event); await find(busy, 'form').props.onSubmit(event);
  assert.equal(run, 1); assert.equal(close, 3);
  const html = render(ScriptPinnedRunDialog, { state: { open: true, name: 'name', busy: true }, actions: nextActions });
  assert.ok(tags(html, 'button').every(disabled));
});

const { ScriptListPopover } = await uiModule('./ScriptListPopover.jsx', {
  './ScriptPluginBadge.jsx': await uiModule('./ScriptPluginBadge.jsx'),
  './ScriptLibraryStatus.jsx': await uiModule('./ScriptLibraryStatus.jsx'),
});
function all(element, predicate) {
  const matches = predicate(element) ? [element] : [];
  for (const child of React.Children.toArray(element?.props?.children)) matches.push(...all(child, predicate));
  return matches;
}
const classElements = (tree, className) => all(tree, element =>
  typeof element?.props?.className === 'string' && element.props.className.split(' ').includes(className));
function listProps(patch = {}, nextActions = {}) {
  const plugins = [{ ...plugin, isPinned: true, shortcutSlot: 4 },
    { ...plugin, id: 'user.script.enabled', name: '可运行', isEnabled: true }];
  return { state: { open: true, plugins, ready: true, writable: true, busy: false, saving: false,
    library: { ready: true, writable: true, saving: false }, ...patch }, disabled: false,
    canRunDocument: true, actions: nextActions, platform: 'Linux' };
}

test('list pin actions use confirmed state and remain available for disabled scripts without closing or running', () => {
  const events = [];
  const props = listProps({}, { setPinned: (...args) => events.push(['pin', ...args]),
    closeList: () => events.push(['close']), runPlugin: id => events.push(['run', id]) });
  const tree = ScriptListPopover(props), pins = classElements(tree, 'script-list-pin');
  assert.equal(pins.length, 2); assert.equal(pins[0].props.disabled, false);
  assert.equal(pins[0].props['aria-pressed'], true);
  assert.equal(pins[0].props.title, 'app.unpin_from_main_toolbar');
  let prevented = 0, stopped = 0;
  const event = { preventDefault: () => prevented++, stopPropagation: () => stopped++ };
  pins[0].props.onClick(event); pins[1].props.onClick(event);
  assert.deepEqual(events, [['pin', false, plugin.id], ['pin', true, 'user.script.enabled']]);
  assert.equal(prevented, 2); assert.equal(stopped, 2);
  assert.equal(pins[0].props['aria-pressed'], true); // No local optimistic change.
});

test('list renders a pin/count trigger, actual count with free limit and only valid pinned slot labels', () => {
  const props = listProps({ pinLimit: 5 }); // A frontend value cannot raise the native free limit.
  const html = render(ScriptListPopover, props);
  assert.ok(html.includes('data-icon-key="pin"'));
  assert.ok(html.includes('script-list-trigger-count">1</span>'));
  assert.ok(html.includes('script-list-count">1/1</span>'));
  assert.ok(html.includes('app.pinned_scripts_pin_hint'));
  assert.ok(html.includes('script-list-shortcut">Ctrl+Alt+4</span>'));
  assert.ok(html.includes('app.save')); assert.ok(!html.includes('app.script_pinning_pending'));
  const mac = render(ScriptListPopover, { ...props, platform: 'MacIntel' });
  assert.ok(mac.includes('script-list-shortcut">⌘⌥4</span>'));
  for (const patch of [{ isPinned: false, shortcutSlot: 4 }, { isPinned: true, shortcutSlot: 0 },
    { isPinned: true, shortcutSlot: 10 }, { isPinned: true, shortcutSlot: '4' }]) {
    const bad = render(ScriptListPopover, listProps({ plugins: [{ ...plugin, ...patch }] }));
    assert.ok(!bad.includes('script-list-shortcut'));
  }
});

test('list pin buttons refuse loading, nonwritable, saving and busy operations without requiring a document', () => {
  let updates = 0;
  const nextActions = { setPinned: () => updates++ };
  for (const patch of [{ ready: false }, { library: { ready: false, writable: true } },
    { library: { ready: true, writable: false } }, { saving: true },
    { library: { ready: true, writable: true, saving: true } }, { busy: true }]) {
    const props = listProps(patch, nextActions);
    const pins = classElements(ScriptListPopover(props), 'script-list-pin');
    assert.ok(pins.every(pin => pin.props.disabled));
    pins[0].props.onClick({ preventDefault() {}, stopPropagation() {} });
  }
  assert.equal(updates, 0);
  const pins = classElements(ScriptListPopover({ ...listProps({}, nextActions), canRunDocument: false }), 'script-list-pin');
  assert.ok(pins.every(pin => !pin.props.disabled));
  pins[0].props.onClick({ preventDefault() {}, stopPropagation() {} }); assert.equal(updates, 1);
});

test('list left button closes before running only enabled scripts, without changing pin state', () => {
  const events = [];
  const props = listProps({}, { setPinned: () => events.push(['pin']), closeList: () => events.push(['close']),
    runPlugin: id => events.push(['run', id]) });
  const rows = classElements(ScriptListPopover(props), 'script-list-run');
  assert.deepEqual(rows.map(row => row.props.disabled), [true, false]);
  rows[0].props.onClick(); rows[1].props.onClick();
  assert.deepEqual(events, [['close'], ['run', 'user.script.enabled']]);
  const withoutDocument = classElements(ScriptListPopover({ ...props, canRunDocument: false }), 'script-list-run');
  withoutDocument[1].props.onClick(); assert.equal(events.length, 2);
});
