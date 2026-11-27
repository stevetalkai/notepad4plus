import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { transform } from 'esbuild';
import { Children } from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { tForLocale } from '../../i18n/zh-Hans.js';

const t = (key, params) => tForLocale('en', key, params);
const source = await readFile(new URL('../../components/StatusBar.jsx', import.meta.url), 'utf8');
const compiled = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
const module = { exports: {} };
const placeholder = () => null;
const childComponents = new Proxy({}, { get: () => placeholder });
vm.runInNewContext(compiled.code, { module, exports: module.exports, require(name) {
  if (name === 'react/jsx-runtime') return jsx;
  if (name === '../i18n/zh-Hans.js') return { t };
  return childComponents;
} });

function render(statistics) {
  const footer = module.exports.StatusBar({ active: { id: 'sample', path: '/sample.txt' }, statistics });
  const html = renderToStaticMarkup(footer);
  return { html, flexItems: Children.toArray(footer.props.children).map(item => item.type),
    reserved: Array.from(html.matchAll(/<span[^>]*aria-hidden="true"[^>]*>([^<]+)<\/span>/g), match => match[1]) };
}

test('clearing or extending a selection keeps the same footer items and reserved widths throughout a drag', () => {
  for (const large of [false, true]) {
    const stats = { line: 1, column: 1, lines: 201, documentStatistics: { totalChars: 9900 }, eol: 'CRLF', large };
    const empty = render(stats);
    assert.deepEqual(empty.reserved, ['Line 201, column 9901']);
    for (const selected of [1, 9, 10, 99, 100, 9900, 0]) {
      const words = large ? null : Math.ceil(selected / 3);
      const current = render({ ...stats, line: 101, column: 102, selected, selectionWords: words });
      assert.deepEqual(current.flexItems, empty.flexItems);
      assert.deepEqual(current.reserved, empty.reserved);
      assert.match(current.html, />Line 101, column 102</);
      assert.equal(current.html.includes('>' + t('app.selection_stats', { words: words ?? 0, count: selected }) + '<'), selected > 0);
    }
  }
});
