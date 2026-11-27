import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LOCALE_RESOURCES } from './resources.js';
import { SUPPORTED_LOCALES } from './localeStore.js';
import { tForLocale } from './translate.js';

const tokens = value => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
const platformKeys = [
  'app.workspace_replace_preview_action', 'app.workspace_replace_preview_readonly_hint',
  'app.workspace_replace_preview_unavailable', 'app.workspace_replace_preview_output_too_large',
];

test('ready summaries retain Japanese, Korean and Chinese file-first source positions', () => {
  const key = 'app.workspace_replace_preview_ready_placeholder';
  const mapping = JSON.parse(fs.readFileSync(new URL('./mainTranslations.json', import.meta.url), 'utf8'));
  assert.deepEqual(mapping[key], { source: key, params: ['matches', 'files'], positional: true });
  for (const { id } of SUPPORTED_LOCALES) {
    const value = tForLocale(id, key, { matches: 121, files: 7 });
    assert.deepEqual(value.match(/\d+/g), ['zh-Hans', 'ja', 'ko'].includes(id) ? ['7', '121'] : ['121', '7'], id);
    assert.deepEqual(tokens(value), []);
  }
});

test('count labels render zero and dirty document names remain literal exactly once', () => {
  const names = 'generated "$& 中文🙂.txt", second {literal}.json…';
  for (const { id } of SUPPORTED_LOCALES) {
    for (const key of ['app.workspace_replace_preview_title', 'app.workspace_replace_preview_match_count']) {
      assert.deepEqual(tokens(LOCALE_RESOURCES[id][key]), ['count']);
      assert.ok(tForLocale(id, key, { count: 0 }).includes('0'), `${id}: ${key}`);
    }
    const message = tForLocale(id, 'app.workspace_replace_dirty_tabs_placeholder', { names });
    assert.equal(message.split(names).length, 2, id);
    assert.ok(LOCALE_RESOURCES[id]['app.workspace_replace_preview_empty']);
    assert.notEqual(LOCALE_RESOURCES[id]['app.workspace_replace_preview_empty'], '');
  }
});

test('read-only preview platform additions retain their wording and have no invented main attribution', () => {
  const mapping = JSON.parse(fs.readFileSync(new URL('./mainTranslations.json', import.meta.url), 'utf8'));
  for (const { id } of SUPPORTED_LOCALES) {
    for (const key of platformKeys) {
      assert.ok(LOCALE_RESOURCES[id][key], `${id}: ${key}`);
      assert.deepEqual(tokens(LOCALE_RESOURCES[id][key]), [], `${id}: ${key}`);
      assert.equal(Object.hasOwn(mapping, key), false, `${key}: platform addition has no invented main attribution`);
      if (id !== 'zh-Hans') assert.notEqual(LOCALE_RESOURCES[id][key], LOCALE_RESOURCES['zh-Hans'][key], `${id}: ${key}`);
    }
    assert.match(LOCALE_RESOURCES[id]['app.workspace_replace_preview_output_too_large'], /64 MiB/);
    for (const key of ['workspace.replace_preview_confirm', 'workspace.replace_preview_backup_hint']) {
      assert.equal(Object.hasOwn(LOCALE_RESOURCES[id], key), false, `${id}: application keys use the stable app prefix`);
    }
  }
  assert.equal(tForLocale('zh-Hans', 'app.workspace_replace_preview_readonly_hint'), '此预览不会修改文件。');
  assert.equal(tForLocale('en', 'app.workspace_replace_preview_readonly_hint'), 'This preview does not modify files.');
});
