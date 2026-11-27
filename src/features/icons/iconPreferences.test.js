import test from 'node:test';
import assert from 'node:assert/strict';
import { APPEARANCE_KEY, normalizeAppearance, patchAppearance, readAppearance, writeAppearance } from '../layout/appearancePreferences.js';

function storage(saved) {
  let text = JSON.stringify(saved);
  return { getItem: key => key === APPEARANCE_KEY ? text : null, setItem: (_key, value) => { text = value; } };
}

test('existing preferences add builtin icons without changing the selected theme or editor settings', () => {
  const current = readAppearance(storage({ theme: 'dark', fontSize: 20, tabSize: 3, minimap: true }));
  assert.equal(current.iconPackId, 'builtin');
  assert.equal(current.theme, 'dark');
  assert.equal(current.fontSize, 20);
  assert.equal(current.tabSize, 3);
  assert.equal(current.minimap, true);
});

test('saved packs this app does not have and damaged pack IDs fall back to the built-in icons', () => {
  for (const iconPackId of ['jelly', '../jelly', '', null, { id: 'jelly' }]) {
    const current = readAppearance(storage({ iconPackId, theme: 'dark', fontSize: 21 }));
    assert.equal(current.iconPackId, 'builtin');
    assert.equal(current.theme, 'dark');
    assert.equal(current.fontSize, 21);
  }
});

test('the icon pack round-trips with ordinary settings', () => {
  const current = normalizeAppearance({ iconPackId: 'builtin', fontSize: 17, wordWrap: true });
  const local = storage({});
  assert.equal(writeAppearance(local, current), true);
  assert.deepEqual(readAppearance(local), current);
});

test('rejected icon selection preserves the current icon and still applies other preferences', () => {
  const unknown = patchAppearance(normalizeAppearance(), { iconPackId: 'unknown', fontSize: 25, theme: 'dark' });
  assert.equal(unknown.iconPackId, 'builtin');
  assert.equal(unknown.fontSize, 25);
  assert.equal(unknown.theme, 'dark');
});
