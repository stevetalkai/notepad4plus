import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LOCALE_RESOURCES } from './resources.js';

const mapping = JSON.parse(fs.readFileSync(new URL('./mainTranslations.json', import.meta.url), 'utf8'));
const imageKeys = Object.keys(mapping).filter(key => key.startsWith('app.markdown_image_') || [
  'app.no_file_path_document_not_saved', 'app.markdown_insert_image_panel_title', 'app.operation_canceled', 'app.saved_placeholder'].includes(key));
const platformKeys = ['app.markdown_image_files', 'app.error.markdownImageUnavailable', 'app.error.markdownImageChanged',
  'app.error.markdownImageMissing', 'app.error.markdownImageInvalidSize', 'app.error.markdownImagePermissionDenied',
  'app.error.markdownImageWriteFailed', 'app.error.markdownHostedSourceStore'];

test('Markdown image labels keep the original translations and named parameters in all eleven languages', () => {
  assert.equal(imageKeys.length, 28);
  for (const [locale, values] of Object.entries(LOCALE_RESOURCES)) {
    for (const key of imageKeys) {
      const names = [...values[key].matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
      assert.deepEqual(names, [...mapping[key].params].sort(), `${locale}: ${key}`);
    }
    for (const key of platformKeys) assert.ok(values[key]?.trim() && !mapping[key], `${locale}: ${key}`);
  }
});
