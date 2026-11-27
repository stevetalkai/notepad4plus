import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LOCALE_RESOURCES } from './resources.js';
import { SUPPORTED_LOCALES, getLocalePreference, setLocale } from './localeStore.js';
import { tForLocale, errorMessage } from './zh-Hans.js';

const tokens = value => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();

test('search result counts, current position, replacement totals, and 2–8 keyword limits resolve in every language', () => {
  const cases = [
    ['app.placeholder_results', { count: 0 }],
    ['app.showing_first_placeholder_only', { count: 2000 }],
    ['app.placeholder_results_showing_first_placeholder_only', { count: 2407, shown: 2000 }],
    ['app.search_result_placeholder', { current: 0, total: 0 }],
    ['app.search_result_placeholder', { current: 4, total: 7 }],
    ['app.replacement_complete_placeholder_replaced', { count: 3 }],
    ['app.placeholder_matches_in_current_file', { count: 7 }],
    ['app.placeholder_matches_in_current_file_showing_first_placeholder', { count: 2407, shown: 2000 }],
    ['app.search_multi_keyword_too_few_placeholder', { count: 2 }],
    ['app.search_multi_keyword_too_many_placeholder', { count: 8 }],
  ];
  for (const { id } of SUPPORTED_LOCALES) {
    for (const [key, params] of cases) {
      assert.deepEqual(tokens(LOCALE_RESOURCES[id][key]), Object.keys(params).sort(), `${id}: ${key} parameters`);
      const message = tForLocale(id, key, params);
      assert.deepEqual(tokens(message), [], `${id}: ${key} resolves`);
      for (const value of Object.values(params)) assert.ok(message.includes(String(value)), `${id}: ${key}: ${value}`);
    }
    const position = tForLocale(id, 'app.search_result_placeholder', { current: 4, total: 7 });
    assert.ok(position.indexOf('4') < position.indexOf('7'), `${id}: current before total`);
  }
  assert.equal(tForLocale('zh-Hans', 'app.search_multi_keyword_too_few_placeholder', { count: 2 }), '多关键词搜索至少需要 2 个关键词');
  assert.equal(tForLocale('zh-Hans', 'app.search_multi_keyword_too_many_placeholder', { count: 8 }), '多关键词搜索最多支持 8 个关键词');
});

test('exported result rows retain original separators, line and column order, and literal text without substitution', () => {
  const text = 'generated "$&" 中文🙂\tsecond part';
  for (const { id } of SUPPORTED_LOCALES) {
    const key = 'app.line_placeholder_col_placeholder_2';
    assert.deepEqual(tokens(LOCALE_RESOURCES[id][key]), ['end', 'line', 'start', 'text']);
    const row = tForLocale(id, key, { line: 19, start: 3, end: 8, text });
    // Eight main translations contain a literal \\t rather than a tab. Some
    // use the original English column label. Preserve that source formatting.
    const separator = LOCALE_RESOURCES[id][key].includes('\t') ? '\t' : '\\t';
    const parts = row.split(separator);
    assert.match(parts[0], /19$/, id);
    assert.match(parts[1], /3-8$/, id);
    assert.equal(parts.slice(2).join(separator), text, id);
    assert.equal(row.split(text).length, 2, `${id}: exact text once`);
    assert.deepEqual(tokens(row), []);
  }
});

test('search text-mode Ctrl+A help is platform-adapted while the original Cmd+A source remains attributed', () => {
  const mapping = JSON.parse(fs.readFileSync(new URL('./mainTranslations.json', import.meta.url), 'utf8'));
  assert.deepEqual(mapping['app.select_all_cmd_plus_a'], { source: 'app.select_all_cmd_plus_a', params: [] });
  assert.equal(Object.hasOwn(mapping, 'app.search_select_all_help'), false);
  for (const { id } of SUPPORTED_LOCALES) {
    assert.match(LOCALE_RESOURCES[id]['app.search_select_all_help'], /Ctrl\+A/, id);
    assert.doesNotMatch(LOCALE_RESOURCES[id]['app.search_select_all_help'], /Cmd|⌘/, id);
    assert.match(LOCALE_RESOURCES[id]['app.select_all_cmd_plus_a'], /Cmd\+A/, id);
    assert.deepEqual(tokens(LOCALE_RESOURCES[id]['app.search_select_all_help']), []);
  }
});

test('search error details remain literal and clipboard failures do not imply a cut operation', () => {
  const previous = getLocalePreference();
  const detail = 'generated regex: "$& 中文🙂"';
  const key = 'app.error.searchClipboardWrite';
  try {
    for (const { id } of SUPPORTED_LOCALES) {
      const error = tForLocale(id, 'app.search_error_placeholder', { detail });
      assert.equal(error.split(detail).length, 2, `${id}: search detail once`);
      assert.deepEqual(tokens(error), [], `${id}: search error resolves`);
      setLocale(id);
      assert.equal(errorMessage({ code: 'searchClipboardWrite', detail }), `${tForLocale(id, key)}\n${detail}`, id);
      assert.deepEqual(tokens(LOCALE_RESOURCES[id][key]), [], id);
      if (id !== 'zh-Hans') assert.notEqual(LOCALE_RESOURCES[id][key], LOCALE_RESOURCES['zh-Hans'][key], id);
    }
    assert.doesNotMatch(tForLocale('zh-Hans', key), /剪切|删除原文/);
    assert.match(tForLocale('zh-Hans', key), /未确认写入成功/);
  } finally { setLocale(previous); }
});
