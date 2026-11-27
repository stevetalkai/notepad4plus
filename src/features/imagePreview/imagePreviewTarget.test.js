import test from 'node:test';
import assert from 'node:assert/strict';
import { documentImageURL, isImagePreviewEntry, isViewOnlyImageEntry } from './imagePreviewTarget.js';
import { documentPreviewKind } from '../preview/previewTarget.js';

const entry = (name, readOnlyInEditor = false) => ({ buffer: { getLanguageId: () => 'plaintext' }, metadata: { name, readOnlyInEditor } });

test('images preview by extension first; binary ones are view-only', () => {
  assert.equal(documentPreviewKind(entry('Logo.SVG')), 'image');
  assert.equal(isViewOnlyImageEntry(entry('Logo.SVG')), false);
  assert.equal(isViewOnlyImageEntry(entry('photo.jpg', true)), true);
  assert.equal(isImagePreviewEntry(entry('notes.md')), false);
  assert.equal(documentImageURL('doc 1', 'v2', 'Mozilla Windows NT'), 'http://document-image.localhost/doc%201?v=v2');
  assert.equal(documentImageURL('doc', 'v', 'Macintosh'), 'document-image://localhost/doc?v=v');
});
