import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_THEME_PACK_ID } from './themePacks.js';
import { allowedThemePackId, canSelectThemePack, themeCssVariables } from './themeSelection.js';
import { APPEARANCE_KEY, normalizeAppearance, patchAppearance, readAppearance, writeAppearance } from '../layout/appearancePreferences.js';

const custom = [{ id: 'custom-00000000-0000-4000-8000-000000000000' }];

test('only exact pack IDs and the listed custom themes can be selected', () => {
  assert.equal(canSelectThemePack('sapphire'), true);
  for (const id of ['missing', 'Sapphire', '', null, undefined, {}, ['sapphire'], custom[0].id]) {
    assert.equal(canSelectThemePack(id), false);
    assert.equal(allowedThemePackId(id), DEFAULT_THEME_PACK_ID);
  }
  assert.equal(canSelectThemePack(custom[0].id, custom), true);
  assert.equal(allowedThemePackId(custom[0].id, custom), custom[0].id);
});

test('a saved custom theme is kept only while its source still lists it', () => {
  const local = { getItem: key => key === APPEARANCE_KEY ? JSON.stringify({ themePackId: custom[0].id,
    theme: 'dark', fontSize: 22, minimap: true }) : null };
  const restored = readAppearance(local);
  assert.equal(restored.themePackId, DEFAULT_THEME_PACK_ID);
  assert.equal(restored.theme, 'dark');
  assert.equal(restored.fontSize, 22);
  assert.equal(restored.minimap, true);
  assert.equal(readAppearance(local, false, custom).themePackId, custom[0].id);
});

test('unknown and malformed saved theme IDs retain mode and ordinary preferences', () => {
  for (const themePackId of ['future-pack', null, {}, ['sapphire'], 2]) {
    const result = normalizeAppearance({ themePackId, theme: 'dark', tabSize: 3 });
    assert.equal(result.themePackId, DEFAULT_THEME_PACK_ID);
    assert.equal(result.theme, 'dark');
    assert.equal(result.tabSize, 3);
  }
});

test('invalid selection is rejected while other requested changes still apply', () => {
  const current = normalizeAppearance({ themePackId: custom[0].id, theme: 'dark', fontSize: 22 }, false, custom);
  const result = patchAppearance(current, { themePackId: 'unknown', fontSize: 23 }, custom);
  assert.equal(result.themePackId, custom[0].id);
  assert.equal(result.fontSize, 23);
});

test('a removed custom theme resets only the theme pack and persists the legal choice', () => {
  const current = normalizeAppearance({ themePackId: custom[0].id, theme: 'dark', fontSize: 24,
    rulers: [90, 100], sidebarWidth: 300, autoSaveInterval: 0 }, false, custom);
  const removed = patchAppearance(current, {});
  assert.deepEqual(removed, { ...current, themePackId: DEFAULT_THEME_PACK_ID });
  let stored;
  assert.equal(writeAppearance({ setItem: (_key, value) => { stored = value; } }, removed), true);
  assert.equal(JSON.parse(stored).themePackId, DEFAULT_THEME_PACK_ID);
  assert.equal(readAppearance({ getItem: () => stored }, false, custom).themePackId, DEFAULT_THEME_PACK_ID);
});

test('theme accents expose all six native semantic groups without changing shell backgrounds', () => {
  const variables = themeCssVariables('sapphire');
  assert.deepEqual(variables, { '--file': 'rgb(29.8% 60.4% 97.6% / 1)', '--tab-color': 'rgb(29.8% 78% 47.5% / 1)',
    '--edit': 'rgb(62% 43.9% 91.8% / 1)', '--script': 'rgb(95.7% 60% 19.6% / 1)',
    '--run-script': 'rgb(29.8% 82% 40% / 1)', '--status-language': 'rgb(10.2% 67.8% 76.1% / 1)' });
  assert.deepEqual(themeCssVariables('unknown'), variables);
  assert.equal(variables['--canvas'], undefined);
  assert.equal(variables['--sidebar'], undefined);
});
