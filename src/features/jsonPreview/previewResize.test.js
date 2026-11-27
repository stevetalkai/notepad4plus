import test from 'node:test';
import assert from 'node:assert/strict';
import { clampPreviewWidthRatio, previewRatioFromHandleClientX, previewResizeFlexStyles,
  readStoredPreviewWidthRatio, writeStoredPreviewWidthRatio, PREVIEW_WIDTH_RATIO_STORAGE_KEY } from './previewResize.js';

test('original preview ratio stays 50% by default, 20–80% at boundaries, and measures the right-hand pane', () => {
  assert.equal(clampPreviewWidthRatio(NaN), .5); assert.equal(clampPreviewWidthRatio(0), .2);
  assert.equal(clampPreviewWidthRatio(1), .8);
  const rect = { left: 100, right: 900, width: 800 };
  assert.equal(previewRatioFromHandleClientX(500, rect), .5);
  assert.equal(previewRatioFromHandleClientX(260, rect), .8);
  assert.equal(previewRatioFromHandleClientX(820, rect), .2);
  assert.deepEqual(previewResizeFlexStyles(.65), { editor: { flex: '0.35 1 0%' }, preview: { flex: '0.65 1 0%' } });
});

test('preview width survives restart using the original key; unavailable storage keeps a usable default', () => {
  const values = new Map(), storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  writeStoredPreviewWidthRatio(storage, .625); assert.equal(values.get(PREVIEW_WIDTH_RATIO_STORAGE_KEY), '0.625');
  assert.equal(readStoredPreviewWidthRatio(storage), .625);
  const denied = { getItem() { throw Error('denied'); }, setItem() { throw Error('denied'); } };
  assert.equal(readStoredPreviewWidthRatio(denied), .5); assert.doesNotThrow(() => writeStoredPreviewWidthRatio(denied, .7));
});
