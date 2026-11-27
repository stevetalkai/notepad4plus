import test from 'node:test';
import assert from 'node:assert/strict';
import { registerExtension } from '../extensions.js';
import { errorMessage, tForLocale } from './translate.js';

test('extension strings are found per language, fall back to English and never replace app strings', () => {
  registerExtension({ id: 'sample', translations: {
    en: { 'app.sample_title': 'Sample {name}', 'app.error.sampleFailed': 'Sample failed', 'app.close': 'Changed' },
    'zh-Hans': { 'app.sample_title': '示例 {name}' },
  } });
  assert.equal(tForLocale('zh-Hans', 'app.sample_title', { name: 'A' }), '示例 A');
  assert.equal(tForLocale('de', 'app.sample_title', { name: 'A' }), 'Sample A');
  assert.equal(tForLocale('en', 'app.close'), 'Close');
  assert.match(errorMessage({ code: 'sampleFailed' }), /Sample failed/);
});
