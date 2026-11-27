import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LOCALE_RESOURCES } from './resources.js';
import { SUPPORTED_LOCALES } from './localeStore.js';
import { tForLocale } from './translate.js';

const tokens = value => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();

test('Chinese and Korean folder summaries put files before matches without changing the call argument order', () => {
  const mapping = JSON.parse(fs.readFileSync(new URL('./mainTranslations.json', import.meta.url), 'utf8'));
  const params = { matches: 121, files: 7, elapsed: '0.25' };
  for (const key of ['app.workspace_search_result_placeholder', 'app.workspace_search_result_truncated_placeholder']) {
    assert.deepEqual(mapping[key], { source: key, params: ['matches', 'files', 'elapsed'], positional: true });
    for (const { id } of SUPPORTED_LOCALES) {
      const message = tForLocale(id, key, params);
      assert.deepEqual(tokens(message), [], `${id}: ${key}`);
      const numbers = message.match(/\d+(?:\.\d+)?/g);
      assert.deepEqual(numbers, id === 'zh-Hans' || id === 'ko'
        ? ['7', '121', '0.25'] : ['121', '7', '0.25'], `${id}: ${key} semantic argument order`);
    }
  }
  assert.equal(tForLocale('zh-Hans', 'app.workspace_search_result_placeholder', params), '在 7 个文件中找到 121 个匹配（0.25 秒）');
  assert.equal(tForLocale('ko', 'app.workspace_search_result_placeholder', params), '7개 파일에서 121개 일치(0.25s)');
});

test('folder progress, skip counts and file-type counts use the agreed parameter names in every language', () => {
  const cases = [
    ['app.folder_search_progress', { scanned: 31, files: 5, skipped: 2 }],
    ['app.folder_search_skipped_count', { count: 201 }],
    ['app.folder_search_skipped_sample', { count: 200 }],
    ['app.workspace_search_matches_placeholder', { count: 0 }],
    ['app.workspace_search_in_files_placeholder', { count: 7 }],
    ['app.workspace_types_more_count', { count: 16 }],
    ['app.workspace_types_selected_count', { count: 3 }],
  ];
  for (const { id } of SUPPORTED_LOCALES) {
    for (const [key, params] of cases) {
      assert.deepEqual(tokens(LOCALE_RESOURCES[id][key]), Object.keys(params).sort(), `${id}: ${key}`);
      const message = tForLocale(id, key, params);
      assert.deepEqual(tokens(message), [], `${id}: ${key}`);
      for (const count of Object.values(params)) assert.ok(message.includes(String(count)), `${id}: ${key}: ${count}`);
    }
    assert.deepEqual(tForLocale(id, 'app.folder_search_progress', cases[0][1]).match(/\d+/g), ['31', '5', '2'], id);
  }
});

test('oversize file and regex details preserve literal values once and keep the original decimal limit hint', () => {
  const size = 'generated $& 2.01 MB', limit = 'generated "1 MB"';
  const detail = 'generated pattern "$& 中文🙂"';
  for (const { id } of SUPPORTED_LOCALES) {
    const large = tForLocale(id, 'app.folder_search_file_too_large', { size, limit });
    assert.deepEqual(tokens(LOCALE_RESOURCES[id]['app.folder_search_file_too_large']), ['limit', 'size']);
    assert.equal(large.split(size).length, 2, `${id}: exact size once`);
    assert.equal(large.split(limit).length, 2, `${id}: exact limit once`);
    assert.ok(large.indexOf(size) < large.indexOf(limit), `${id}: size before limit`);
    assert.deepEqual(tokens(large), []);
    const regex = tForLocale(id, 'app.workspace_regex_invalid_placeholder', { detail });
    assert.equal(regex.split(detail).length, 2, `${id}: exact regex detail once`);
    assert.deepEqual(tokens(regex), []);
  }
  assert.equal(tForLocale('zh-Hans', 'app.folder_search_size_limit'), '超过 1 MB 的文件会跳过并列出原因；不跟随符号链接。');
});

test('folder cancellation and the all-types chip use their folder-search originals without unrelated operation labels', () => {
  const mapping = JSON.parse(fs.readFileSync(new URL('./mainTranslations.json', import.meta.url), 'utf8'));
  assert.deepEqual(mapping['app.folder_search_cancelled'], { source: 'app.folder_search_cancelled', params: [] });
  assert.deepEqual(mapping['app.workspace_search_all_types'], { source: 'filetree.batch_all_types', params: [] });
  assert.equal(Object.hasOwn(LOCALE_RESOURCES.en, 'filetree.batch_all_types'), false);
  for (const { id } of SUPPORTED_LOCALES) {
    assert.deepEqual(tokens(LOCALE_RESOURCES[id]['app.folder_search_cancelled']), [], id);
    assert.match(LOCALE_RESOURCES[id]['app.workspace_search_all_types'], /^\* /, id);
  }
  assert.equal(tForLocale('zh-Hans', 'app.folder_search_cancelled'), '已取消，搜索未完成');
  assert.doesNotMatch(tForLocale('zh-Hans', 'app.folder_search_cancelled'), /AI/);
});
