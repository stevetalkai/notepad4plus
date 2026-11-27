import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LOCALE_RESOURCES } from './resources.js';

const mapping = JSON.parse(fs.readFileSync(new URL('./mainTranslations.json', import.meta.url), 'utf8'));

test('preview selection copy, clipboard success and file location reuse complete platform labels', () => {
  for (const [locale, values] of Object.entries(LOCALE_RESOURCES)) {
    for (const key of ['app.copy', 'app.copied_to_clipboard', 'app.reveal_in_file_manager']) {
      assert.equal(typeof values[key], 'string', `${locale}: ${key}`);
      assert.ok(values[key].trim(), `${locale}: ${key}`);
      assert.doesNotMatch(values[key], /\{\w+\}/, `${locale}: ${key}`);
    }
    assert.doesNotMatch(values['app.reveal_in_file_manager'], /Finder/, locale);
  }
  assert.equal(mapping['app.copied_to_clipboard'].source, 'app.copied_to_clipboard');
  assert.equal(Object.hasOwn(mapping, 'app.reveal_in_file_manager'), false);
});
