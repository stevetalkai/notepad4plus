import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import * as icons from 'lucide-react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as resize from '../jsonPreview/previewResize.js';
import * as resources from './markdownPreviewResources.js';

const labels = { t: (key, args) => args ? `${key}:${args.level}` : key };
async function load(file, extra = {}) {
  const source = await readFile(new URL(file, import.meta.url), 'utf8');
  const output = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' }), module = { exports: {} };
  const imports = { react: { ...React, useEffect() {}, useLayoutEffect() {} }, 'react/jsx-runtime': jsx, 'lucide-react': icons,
    '../../i18n/zh-Hans.js': labels, '../jsonPreview/previewResize.js': resize,
    './markdownPreviewResources.js': resources, '../split/splitPointerDrag.js': { installSplitPointerDrag() {} }, ...extra };
  new vm.Script(output.code).runInNewContext({ module, exports: module.exports,
    require(name) { if (name.endsWith('.css')) return {}; assert.ok(name in imports, name); return imports[name]; } });
  return module.exports;
}

test('actual Markdown layout keeps the editor parent while preview controls, heading depth and font bounds follow main', async () => {
  const toc = await load('./MarkdownPreviewToc.jsx'), messages = await load('./MarkdownPreviewMessages.jsx');
  const { MarkdownPreviewArea } = await load('./MarkdownPreviewArea.jsx', { './MarkdownPreviewToc.jsx': toc,
    './MarkdownPreviewMessages.jsx': messages, './MarkdownPreviewContextMenu.jsx': { MarkdownPreviewContextMenu: () => null } });
  const controller = { attachPreview() {}, attachLayout() {}, close() {}, copyAll() {}, setSyncEnabled() {}, setTocOpen() {}, revealHeading() {} };
  const state = { enabled: true, rendering: false, headings: [{ id: 'heading', title: '<Title>', startLine: 1, depth: 3 }],
    syncEnabled: true, tocOpen: true, connectionLine: null, error: null, copyError: null, linkError: null,
    resourceWarning: null, unreadableImages: [], authorizationNeeded: false };
  const render = props => renderToStaticMarkup(React.createElement(MarkdownPreviewArea, { state, controller,
    children: React.createElement('div', { 'data-original-editor': true }, 'editor'), ...props }));
  for (const [value, expected] of [[undefined, 14], [1, 8], [90, 48], [18, 18]]) {
    const html = render({ fontSize: value }); assert.ok(html.includes(`font-size:${expected}px`));
    assert.equal((html.match(/data-original-editor/g) ?? []).length, 1);
    assert.ok(html.includes('markdown-preview-editor-group')); assert.ok(html.includes('aria-orientation="vertical"'));
    assert.ok(html.includes('app.markdown_copy_all')); assert.ok(html.includes('app.hide_preview'));
    assert.ok(html.includes('app.markdown_heading_level:3')); assert.ok(html.includes('&lt;Title&gt;'));
    assert.ok(html.includes('padding-left:34px')); assert.ok(html.includes('aria-pressed="true"'));
  }
  const closed = render({ state: { ...state, enabled: false } });
  assert.ok(closed.includes('markdown-preview-editor-group')); assert.ok(closed.includes('data-original-editor'));
  assert.ok(!closed.includes('markdown-preview-pane')); assert.ok(!closed.includes('data-markdown-preview'));
});
