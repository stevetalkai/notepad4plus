import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { transform } from 'esbuild';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { editorCommands } from '../editor/commandCatalog.js';
import * as toolbarItems from '../toolbar/toolbarItems.js';
import { t } from '../../i18n/zh-Hans.js';

// Render the real toolbar without starting another application or touching
// the user's open documents. Child menus/icons do not affect this button.
const source = await readFile(new URL('../../components/Toolbar.jsx', import.meta.url), 'utf8');
const compiled = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
const module = { exports: {} };
const placeholder = new Proxy({}, { get: () => () => null });
vm.runInNewContext(compiled.code, {
  module, exports: module.exports, require(specifier) {
    if (specifier === 'react') return { ...React, useSyncExternalStore: (_, getSnapshot) => getSnapshot() };
    if (specifier === '../features/toolbar/ToolbarVisibilityStore.js') return { toolbarVisibilityStore: () => ({
      subscribe: () => () => {}, getSnapshot: () => ({}), isVisible: () => true,
    }) };
    if (specifier === 'react/jsx-runtime') return jsxRuntime;
    if (specifier === '../features/toolbar/toolbarItems.js') return toolbarItems;
    if (specifier === '../i18n/zh-Hans.js') return { t };
    return placeholder;
  },
});

function symbolsButton(props = {}) {
  const root = module.exports.Toolbar({ appearance: {}, onAction() {}, ...props });
  function find(node) {
    if (!node || typeof node !== 'object') return null;
    if (node.type === 'button' && node.props['aria-label'] === t('app.symbols')) return node.props;
    for (const child of React.Children.toArray(node.props?.children)) {
      const found = find(child);
      if (found) return found;
    }
    return null;
  }
  const button = find(root);
  assert.ok(button, 'toolbar must expose its symbols button');
  return button;
}

test('symbols toolbar button is enabled for C++ and dispatches the existing editor command', () => {
  const calls = [];
  const button = symbolsButton({ active: { id: 'cpp-document', name: 'example.cpp' },
    onAction: id => calls.push(id) });
  assert.equal(!!button.disabled, false);
  assert.equal(button.title, t('app.symbols'));
  button.onClick();
  assert.deepEqual(calls, ['goto-symbol']);
  assert.equal(editorCommands.find(command => command.id === calls[0])?.action, 'editor.action.quickOutline');
});

test('symbols toolbar button cannot target an absent document, busy operation or comparison', () => {
  const active = { id: 'cpp-document', name: 'example.cpp' };
  for (const props of [{}, { active, busy: true }, { active, comparison: {} }]) {
    assert.equal(!!symbolsButton(props).disabled, true);
  }
});
