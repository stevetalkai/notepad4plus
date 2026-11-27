import test from 'node:test';
import assert from 'node:assert/strict';
import { registerEditorThemes } from './editorThemes.js';
import { themePacks, DEFAULT_THEME_PACK_ID, getThemePack, editorThemeName } from './themePacks.js';

// The free app has Sapphire only. Another edition registers its packs and then
// imports this file, so every pack it adds is checked as well.
const packs = themePacks();

const migratedEditorThemes = new Map();
registerEditorThemes({ editor: { defineTheme(id, value) {
  assert.ok(!migratedEditorThemes.has(id), `duplicate migrated editor theme: ${id}`);
  migratedEditorThemes.set(id, value);
} } });

test('each pack resolves its separate light and dark dictionary', () => {
  for (const pack of packs) {
    assert.equal(getThemePack(pack.id), pack);
    assert.equal(editorThemeName(pack.id, 'dark'), pack.monacoThemeDark);
    assert.equal(editorThemeName(pack.id, 'light'), pack.monacoThemeLight);
    assert.ok(migratedEditorThemes.has(editorThemeName(pack.id, 'dark')));
    assert.ok(migratedEditorThemes.has(editorThemeName(pack.id, 'light')));
  }
});

test('unknown, missing and display-name IDs return the Sapphire default without changing any pack', () => {
  const fallback = getThemePack(DEFAULT_THEME_PACK_ID);
  for (const id of ['missing', '', undefined, null, 'Nord', 'Tokyo Night', 'rose-pine-dark']) {
    assert.equal(getThemePack(id), fallback);
    assert.equal(getThemePack(id).name, 'Sapphire');
    assert.equal(editorThemeName(id, 'dark'), 'sapphire-dark');
    assert.equal(editorThemeName(id, 'light'), 'sapphire-light');
  }
  const original = [...packs];
  for (const pack of packs) {
    assert.throws(() => { pack.colors.fileGroup[0] = 0; }, TypeError);
    assert.throws(() => { pack.name = 'changed'; }, TypeError);
  }
  assert.deepEqual(themePacks(), original);
});
