import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import * as i18n from '../../i18n/zh-Hans.js';
import * as extensions from '../../extensions.js';
import * as presentation from './markdownActionPresentation.js';
import * as form from './markdownFormDialog.js';
import * as table from './markdownTableForm.js';

async function uiModule(file) {
  const source = await readFile(new URL(file, import.meta.url), 'utf8');
  const compiled = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const imports = { react: React, 'react/jsx-runtime': jsx, 'react-dom': { createPortal: () => { throw new Error('Context menus need the real browser'); } },
    '../../i18n/zh-Hans.js': i18n, '../../extensions.js': extensions, './markdownActionPresentation.js': presentation, './markdownFormDialog.js': form, './markdownTableForm.js': table };
  const module = { exports: {} };
  new vm.Script(compiled.code, { filename: file }).runInNewContext({ module, exports: module.exports,
    require(name) { if (name.endsWith('.css')) return {}; if (!(name in imports)) throw new Error(`Missing UI fixture: ${name}`); return imports[name]; } });
  return module.exports;
}
const { MarkdownLinkDialog } = await uiModule('./MarkdownLinkDialog.jsx');
const { MarkdownTableDialog } = await uiModule('./MarkdownTableDialog.jsx');
const { MarkdownEditingControls } = await uiModule('./MarkdownEditingControls.jsx');
const html = (Component, props) => renderToStaticMarkup(React.createElement(Component, props));

test('actual Markdown controls keep original selection order and link/table fields, alignment controls and rejected input visible', () => {
  const actions = ['inline.bold', 'inline.italic', 'link.insert'].map((id, index) => ({ id, compactLabel: ['B', 'I', 'LINK'][index] }));
  const controls = html(MarkdownEditingControls, { state: { selectionMenu: { top: 80, left: 20, actions } }, controller: {} });
  assert.ok(controls.indexOf('>B</button>') < controls.indexOf('>I</button>')); assert.ok(controls.indexOf('>I</button>') < controls.indexOf('>LINK</button>'));
  const error = { localizationKey: 'app.markdown_editing_changed' };
  const link = html(MarkdownLinkDialog, { dialog: { actionID: 'link.insert', title: 'Keep <title>', url: '' }, error, onCancel() {}, onSubmit() {} });
  assert.ok(link.includes('data-markdown-editing-dialog')); assert.ok(link.includes('value="Keep &lt;title&gt;"'));
  assert.ok(link.includes('type="submit" disabled=""')); assert.ok(link.includes(i18n.t(error.localizationKey)));
  const grid = html(MarkdownTableDialog, { dialog: { actionID: 'table.resize', rows: 2, columns: 2,
    cells: [['A', 'B'], ['kept', ''], ['', 'last']], alignments: ['center', 'right'] }, onCancel() {}, onSubmit() {} });
  assert.ok(grid.includes('min="1" max="20"')); assert.ok(grid.includes('min="1" max="10"'));
  assert.equal((grid.match(/aria-pressed="true"/g) ?? []).length, 2);
  assert.ok(grid.includes('value="kept"')); assert.ok(grid.includes('value="last"')); assert.ok(grid.includes(i18n.t('app.save')));
});
