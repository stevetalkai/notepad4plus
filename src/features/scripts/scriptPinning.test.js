import assert from 'node:assert/strict';
import test from 'node:test';
import { getToolbarPinnedScripts, getShortcutPinnedScripts, getScriptForSlot } from './scriptPinning.js';
import { libraryUser } from './scriptLibraryTestSupport.js';

const pinned = (id, time, slot, extra = {}) => libraryUser(id, 'code', {
  isPinned: true, pinnedAt: time, shortcutSlot: slot, ...extra });

test('toolbar order follows pin time then ID, includes disabled and slotless items, and never sorts input', () => {
  const input = [pinned('z', 30, 1), pinned('b', 10, 9, { isEnabled: false }), pinned('a', 10, null),
    libraryUser('unpinned', 'code', { pinnedAt: 0, shortcutSlot: 2 }), pinned('fallback', null, null, { updatedAt: 20 })];
  const original = structuredClone(input);
  assert.deepEqual(getToolbarPinnedScripts(input).map(item => item.id), ['a', 'b', 'fallback', 'z']);
  assert.deepEqual(input, original); assert.equal(getToolbarPinnedScripts(input).length, 4);
});

test('shortcut order follows slot, built-in kind, localized case-insensitive name, then ID', () => {
  const input = [pinned('second-slot', 0, 2), pinned('z', 40, 1, { name: 'alpha' }),
    pinned('a', 60, 1, { name: 'ALPHA' }), pinned('builtin', 50, 1, { name: 'Zulu', kind: 'builtIn' }),
    pinned('accent', 70, 1, { name: 'á' }), pinned('disabled', 10, 9, { isEnabled: false }), pinned('slotless', 1, null)];
  const original = structuredClone(input), sorted = getShortcutPinnedScripts(input, 'en');
  assert.deepEqual(sorted.map(item => item.id), ['builtin', 'accent', 'a', 'z', 'second-slot', 'disabled']);
  assert.deepEqual(input, original);
});

test('localized name sorting respects Swedish accents rather than using code-point or English order', () => {
  const input = [pinned('accent', 0, 1, { name: 'Åland' }), pinned('latin', 0, 1, { name: 'Zulu' })];
  assert.deepEqual(getShortcutPinnedScripts(input, 'en').map(item => item.id), ['accent', 'latin']);
  assert.deepEqual(getShortcutPinnedScripts(input, 'sv').map(item => item.id), ['latin', 'accent']);
  const accents = [pinned('accent', 0, 1, { name: 'É' }), pinned('unaccented', 0, 1, { name: 'E' })];
  assert.deepEqual(getShortcutPinnedScripts(accents, 'en').map(item => item.id), ['unaccented', 'accent']);
});

test('slot lookup requires pinned native records and keeps disabled item available for the run guard', () => {
  const disabled = pinned('disabled', 0, 9, { isEnabled: false });
  const input = [libraryUser('unfixed', 'code', { shortcutSlot: 1 }), disabled, pinned('slotless', 0, null)];
  assert.equal(getScriptForSlot(input, 1), null); assert.equal(getScriptForSlot(input, 9), disabled);
  for (const value of [null, 0, 10, -1, '9', 1.2, true, NaN]) assert.equal(getScriptForSlot(input, value), null);
  assert.deepEqual(getShortcutPinnedScripts(input).map(item => item.id), ['disabled']);
});
