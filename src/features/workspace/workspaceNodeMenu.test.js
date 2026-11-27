import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import * as icons from 'lucide-react';

// Call the actual component with inert hooks and inspect the returned element
// tree, so the handlers can be invoked the way the menu receives real events.
const source = await readFile(new URL('./WorkspaceNodeMenu.jsx', import.meta.url), 'utf8');
const compiled = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
const modules = { react: { ...React, useRef: current => ({ current }), useState: value => [value, () => {}], useLayoutEffect() {} },
  '../split/EditorGroupPicker.jsx': { EditorGroupPicker: () => null },
  'react/jsx-runtime': jsx, 'lucide-react': icons, '../../i18n/zh-Hans.js': { t: key => key } };
const module = { exports: {} };
new vm.Script(compiled.code).runInNewContext({ module, exports: module.exports,
  require(name) { if (name.endsWith('.css')) return {}; assert.ok(name in modules, name); return modules[name]; } });
const { WorkspaceNodeMenu } = module.exports;

function elements(node, found = []) {
  if (Array.isArray(node)) node.forEach(child => elements(child, found));
  else if (node && typeof node === 'object' && node.props) {
    found.push(node); elements(node.props.children, found);
  }
  return found;
}
function menu(isDirectory) {
  const calls = [], dismissed = [], renamed = [];
  // Arguments are created inside the vm context; copy them before comparing.
  const record = args => calls.push(JSON.parse(JSON.stringify(args)));
  const target = { x: 10, y: 10, isDirectory, nodeId: 'node-1', root: 'root', node: { id: 'node-1' }, treeGeneration: 3 };
  const root = WorkspaceNodeMenu({ target, baseline: null, onAction: (...args) => record(args),
    onDismiss: (...args) => dismissed.push(args), onRename: () => renamed.push(true) });
  const items = elements(root).filter(element => element.props.role === 'menuitem');
  const label = item => elements(item.props.children).find(child => child.type === 'span')?.props.children;
  return { root, calls, dismissed, renamed, item: key => items.find(item => label(item) === key) };
}

test('mouse down inside the workspace menu keeps focus, so WebKit cannot dismiss it before the click', () => {
  const { root } = menu(true);
  let prevented = false;
  root.props.onMouseDown({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  // Keyboard focus leaving the menu still closes it.
  const dismissed = menu(true);
  dismissed.root.props.onBlur({ currentTarget: { contains: () => false }, relatedTarget: null });
  assert.deepEqual(dismissed.dismissed, [[false]]);
});

test('folder menu items reach their workspace actions', () => {
  const folder = menu(true);
  for (const [key, id] of [['app.folder_search_here', 'workspace-search-folder'], ['app.new_file_here', 'workspace-create-file']]) {
    folder.item(key).props.onClick();
    assert.deepEqual(folder.calls.at(-1), [id, null, { directoryId: 'node-1' }]);
  }
  const utility = { nodeId: 'node-1', target: { root: 'root', node: { id: 'node-1' }, treeGeneration: 3 } };
  for (const [key, id] of [['app.reveal_in_file_manager', 'workspace-show-node'], ['app.copy_file_path', 'workspace-copy-path'],
    ['app.copy_file_name', 'workspace-copy-name'], ['app.collapse_all', 'workspace-collapse-directory'],
    ['app.move_to_trash', 'workspace-trash']]) {
    folder.item(key).props.onClick();
    assert.deepEqual(folder.calls.at(-1), [id, null, utility]);
  }
  folder.item('app.rename').props.onClick();
  assert.equal(folder.renamed.length, 1);
});

test('file menu items reach their workspace actions', () => {
  const file = menu(false);
  for (const [key, id] of [['app.open_in_editor', 'workspace-file'], ['app.duplicate_file', 'workspace-duplicate-file'],
    ['app.compare_mark_as_baseline', 'workspace-compare-mark']]) {
    file.item(key).props.onClick();
    assert.deepEqual(file.calls.at(-1), [id, null, { nodeId: 'node-1' }]);
  }
  assert.equal(file.item('app.collapse_all'), undefined);
});
