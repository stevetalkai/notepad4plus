import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPreviewPalette, contrastRatio } from './previewPalette.js';
import { applyPreviewTheme, previewPaletteForRoot } from './previewTheme.js';

test('preview text, syntax and selected values remain readable with light, dark and transparent custom colors', () => {
  for (const background of ['#ffffff', '#000000', '#eeeeee00', '#7700dd80']) {
    const definition = { colors: { 'editor.background': background, 'editor.foreground': '#888888', 'editorCursor.foreground': '#ffff00' },
      rules: [{ token: 'keyword', foreground: 'aaaaaa' }] };
    const palette = buildPreviewPalette(definition, 'dark');
    for (const token of ['foreground', 'muted', 'keyword', 'number', 'string', 'accent']) {
      for (const surface of ['background', 'surface', 'selected']) assert.ok(contrastRatio(palette[token], palette[surface]) >= 4.4, `${background}: ${token}/${surface}`);
    }
  }
});
test('switching back to a built-in theme clears only preview-specific variables', () => {
  const values = new Map([['--canvas', '#123456']]);
  const root = { dataset: {}, style: { setProperty: (key, value) => values.set(key, value), removeProperty: key => values.delete(key) } };
  applyPreviewTheme(root, { colors: { 'editor.background': '#111111', 'editor.foreground': '#eeeeee' }, rules: [] }, 'dark');
  assert.ok(previewPaletteForRoot(root)); assert.equal(root.dataset.customPreviewTheme, 'true');
  applyPreviewTheme(root, null, 'light');
  assert.equal(previewPaletteForRoot(root), undefined); assert.equal(root.dataset.customPreviewTheme, undefined);
  assert.deepEqual([...values.keys()], ['--canvas']);
});
