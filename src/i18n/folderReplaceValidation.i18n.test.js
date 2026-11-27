import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LOCALE_RESOURCES } from './resources.js';
import { SUPPORTED_LOCALES } from './localeStore.js';
import { tForLocale } from './translate.js';

const key = 'app.workspace_replace_preview_changed';
const mappingPath = new URL('./mainTranslations.json', import.meta.url);

test('the platform freshness explanation has one filename parameter and no invented main source', () => {
  const mapping = JSON.parse(fs.readFileSync(mappingPath, 'utf8'));
  assert.equal(Object.hasOwn(mapping, key), false);
  const baseline = Object.keys(LOCALE_RESOURCES['zh-Hans']).sort();
  for (const { id } of SUPPORTED_LOCALES) {
    assert.deepEqual(Object.keys(LOCALE_RESOURCES[id]).sort(), baseline, id);
    assert.deepEqual([...LOCALE_RESOURCES[id][key].matchAll(/\{(\w+)\}/g)].map(match => match[1]), ['name'], id);
    if (id !== 'zh-Hans') assert.notEqual(LOCALE_RESOURCES[id][key], LOCALE_RESOURCES['zh-Hans'][key], id);
  }
  assert.equal(tForLocale('zh-Hans', key, { name: 'generated.txt' }), '预览后文件已变化：generated.txt。请重新生成预览。');
});

