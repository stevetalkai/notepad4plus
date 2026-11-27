import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LOCALE_RESOURCES } from './resources.js';
import { tForLocale } from './translate.js';

const mainMapping = JSON.parse(fs.readFileSync(new URL('./mainTranslations.json', import.meta.url), 'utf8'));
const platformSuffixes = ['preview', 'sync_enable', 'sync_disable', 'heading_level',
  'copy_code', 'copied', 'copied_code', 'preview_error', 'copy_error', 'open_link_error',
  'resource_warning', 'image_missing', 'image_permission_denied', 'image_changed',
  'image_link', 'image_not_file', 'image_unavailable'];
const placeholders = value => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();

test('literal controls and actual preview failures have complete translations without invented main attribution', () => {
  for (const [locale, resource] of Object.entries(LOCALE_RESOURCES)) {
    for (const suffix of platformSuffixes) {
      const key = `app.markdown_${suffix}`;
      assert.equal(typeof resource[key], 'string', `${locale}: ${key}`);
      assert.ok(resource[key].trim(), `${locale}: ${key}`);
      assert.equal(Object.hasOwn(mainMapping, key), false, key);
      assert.deepEqual(placeholders(resource[key]), suffix === 'heading_level' ? ['level'] : [], key);
      if (locale !== 'zh-Hans' && suffix !== 'heading_level') {
        assert.notEqual(resource[key], LOCALE_RESOURCES['zh-Hans'][key], `${locale}: ${key}`);
      }
    }
    assert.equal(tForLocale(locale, 'app.markdown_heading_level', { level: 3 }), 'H3');
    for (const suffix of ['image_missing', 'image_permission_denied', 'image_changed',
      'image_link', 'image_not_file', 'image_unavailable']) {
      assert.doesNotMatch(resource[`app.markdown_${suffix}`], /markdownPreview|\{\w+\}/);
    }
  }
});

test('Markdown picker and automatic sync notice retain their main keys and the original reference argument', () => {
  const expected = {
    'app.markdown_sync_disabled_for_editing': { source: 'app.markdown_sync.disabled_for_editing', params: [] },
    'app.markdown_authorize_images': { source: 'app.authorize', params: [] },
    'app.request_read_permission': { source: 'app.request_read_permission', params: [] },
    'app.authorize': { source: 'app.authorize', params: [] },
    'app.markdown_preview_image_unreadable': { source: 'app.markdown_preview_image_unreadable', params: ['reference'] },
  };
  const reference = '../images/name-$&-中文🙂.svg#view';
  for (const [key, entry] of Object.entries(expected)) assert.deepEqual(mainMapping[key], entry, key);
  for (const [locale, resource] of Object.entries(LOCALE_RESOURCES)) {
    for (const [key, { params }] of Object.entries(expected)) {
      assert.deepEqual(placeholders(resource[key]), params, `${locale}: ${key}`);
    }
    const message = tForLocale(locale, 'app.markdown_preview_image_unreadable', { reference });
    assert.equal(message.split(reference).length, 2, locale);
    assert.deepEqual(placeholders(message), [], locale);
    assert.equal(resource['app.markdown_authorize_images'], resource['app.authorize'], locale);
  }
});
