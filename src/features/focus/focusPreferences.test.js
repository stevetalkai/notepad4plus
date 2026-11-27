import test from 'node:test';
import assert from 'node:assert/strict';
import { FOCUS_PREFERENCES_KEY, MINIMAL_BACKGROUNDS, MINIMAL_TEXT_COLORS, MINIMAL_DEFAULTS,
  normalizeMinimalHex, normalizeFocusPreferences, patchFocusPreferences,
  readFocusPreferences, writeFocusPreferences, minimalColors } from './focusPreferences.js';

test('missing preferences use the native defaults without restoring a mode or permission', () => {
  const expected = {
    backgroundId: 'paper', customBackground: '#FFF7D6', usesCustomBackground: false,
    textColorId: 'ink', customTextColor: '#111827', usesCustomTextColor: false, fontSize: 16,
  };
  assert.equal(MINIMAL_BACKGROUNDS.length, 8);
  assert.equal(MINIMAL_TEXT_COLORS.length, 8);
  assert.deepEqual(MINIMAL_DEFAULTS, expected);
  assert.deepEqual(normalizeFocusPreferences(), expected);
  assert.deepEqual(normalizeFocusPreferences({ ...expected, mode: 'minimal', hasProAccess: true }), expected);
});

test('custom HEX accepts one optional prefix, trims outer whitespace and preserves only six ASCII digits', () => {
  for (const value of ['#a1b2c3', 'a1b2c3', ' \t#a1B2c3\r\n', '\u00a0a1b2c3\u00a0']) {
    assert.equal(normalizeMinimalHex(value), '#A1B2C3');
  }
  for (const value of ['#abc', '#12345678', '##123456', '#12 3456', '#GG1234', '', '１２３４５６', null, 123456, ['123456']]) {
    assert.equal(normalizeMinimalHex(value), null);
    assert.equal(normalizeMinimalHex(value, '#FFFFFF'), '#FFFFFF');
  }
});

test('restoration rejects unknown IDs, corrupt colors and wrong types while retaining valid fields', () => {
  const prefs = normalizeFocusPreferences({ backgroundId: 'warmgray', textColorId: 'future',
    customBackground: '#bad', customTextColor: '#12345678', usesCustomBackground: 'true',
    usesCustomTextColor: 1, fontSize: '24', mode: 'zen' });
  assert.deepEqual(prefs, MINIMAL_DEFAULTS);
  for (const value of [null, [], 7, 'saved', false]) assert.deepEqual(normalizeFocusPreferences(value), MINIMAL_DEFAULTS);
  const restored = normalizeFocusPreferences({ backgroundId: 'warmGray', textColorId: 'purple', fontSize: 22,
    customBackground: ' abcdef ', customTextColor: ' 102030 ', usesCustomTextColor: true });
  assert.equal(restored.backgroundId, 'warmGray');
  assert.equal(restored.fontSize, 22);
  assert.deepEqual(minimalColors(restored), { background: '#FFD8B5', foreground: '#102030' });
});

test('integer font sizes clamp to native bounds and fractional or invalid values use the default', () => {
  const min = 12;
  const max = 32;
  assert.equal(normalizeFocusPreferences({ fontSize: min - 1 }).fontSize, min);
  assert.equal(normalizeFocusPreferences({ fontSize: max + 1 }).fontSize, max);
  for (const fontSize of [min, 16, 24, max]) assert.equal(normalizeFocusPreferences({ fontSize }).fontSize, fontSize);
  for (const fontSize of [16.5, NaN, Infinity, null, '24']) {
    assert.equal(normalizeFocusPreferences({ fontSize }).fontSize, MINIMAL_DEFAULTS.fontSize);
  }
});

test('preset selection disables custom display without discarding remembered custom colors', () => {
  const custom = normalizeFocusPreferences({ customBackground: '#123456', customTextColor: '#ABCDEF',
    usesCustomBackground: true, usesCustomTextColor: true, fontSize: 22 });
  const selected = patchFocusPreferences(custom, { backgroundId: 'sky', usesCustomBackground: false,
    textColorId: 'brown', usesCustomTextColor: false });
  assert.deepEqual(minimalColors(selected), { background: '#D7E8FF', foreground: '#7C2D12' });
  assert.equal(selected.customBackground, '#123456');
  assert.equal(selected.customTextColor, '#ABCDEF');
  assert.equal(selected.fontSize, 22);
  assert.deepEqual(minimalColors(patchFocusPreferences(selected, { usesCustomBackground: true, usesCustomTextColor: true })),
    { background: '#123456', foreground: '#ABCDEF' });
});

test('invalid custom actions retain the displayed preset color rather than stale custom values', () => {
  const previous = normalizeFocusPreferences({ backgroundId: 'sage', textColorId: 'blue',
    customBackground: '#000000', customTextColor: '#FFFFFF', fontSize: 24 });
  const after = patchFocusPreferences(previous, { customBackground: '#nope', usesCustomBackground: true,
    customTextColor: '#bad', usesCustomTextColor: true });
  assert.deepEqual(minimalColors(after), minimalColors(previous));
  assert.equal(after.customBackground, '#DFF7D8');
  assert.equal(after.customTextColor, '#1D4ED8');
  assert.equal(after.fontSize, 24);
  assert.equal(after.usesCustomBackground, true);
  assert.deepEqual(minimalColors(normalizeFocusPreferences({ customBackground: '#nope', usesCustomBackground: true })),
    { background: '#FFF7D6', foreground: '#111827' });
});

test('invalid custom actions retain an active custom color and valid actions normalize new colors', () => {
  const custom = normalizeFocusPreferences({ customBackground: '#123456', customTextColor: '#ABCDEF',
    usesCustomBackground: true, usesCustomTextColor: true });
  assert.deepEqual(patchFocusPreferences(custom, { customBackground: null, customTextColor: '#bad' }), custom);
  const changed = patchFocusPreferences(custom, { customBackground: ' 345abc ', customTextColor: '#c0ffee', fontSize: 99 });
  assert.deepEqual(minimalColors(changed), { background: '#345ABC', foreground: '#C0FFEE' });
  assert.equal(changed.fontSize, 32);
  assert.deepEqual(custom.customBackground, '#123456');
});

test('unknown preset changes follow the native default rule and do not retain an unrelated old choice', () => {
  const current = normalizeFocusPreferences({ backgroundId: 'lavender', textColorId: 'green', fontSize: 24 });
  const changed = patchFocusPreferences(current, { backgroundId: 'missing', textColorId: 'missing', fontSize: 25 });
  assert.equal(changed.backgroundId, MINIMAL_DEFAULTS.backgroundId);
  assert.equal(changed.textColorId, MINIMAL_DEFAULTS.textColorId);
  assert.equal(changed.fontSize, 25);
  assert.deepEqual(patchFocusPreferences(current, null), current);
});

test('saving and reading restore all seven settings while excluding mode, layout and permissions', () => {
  const current = normalizeFocusPreferences({ backgroundId: 'rose', textColorId: 'slate', customBackground: '#010203',
    customTextColor: '#040506', usesCustomBackground: true, usesCustomTextColor: true, fontSize: 28 });
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  assert.equal(writeFocusPreferences(storage, { ...current, mode: 'minimal', sidebar: false, hasProAccess: true }), true);
  assert.deepEqual(JSON.parse(values.get(FOCUS_PREFERENCES_KEY)), current);
  assert.deepEqual(readFocusPreferences(storage), current);
});

test('unavailable or corrupt storage reports failed writes and returns usable defaults', () => {
  assert.deepEqual(readFocusPreferences(null), MINIMAL_DEFAULTS);
  for (const value of ['{', 'null', '[]', 'false', '"saved"']) {
    assert.deepEqual(readFocusPreferences({ getItem: () => value }), MINIMAL_DEFAULTS);
  }
  const failed = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); } };
  assert.deepEqual(readFocusPreferences(failed), MINIMAL_DEFAULTS);
  assert.equal(writeFocusPreferences(failed, MINIMAL_DEFAULTS), false);
  assert.equal(writeFocusPreferences(null, MINIMAL_DEFAULTS), false);
});

test('shared defaults and color directories remain immutable across independent preference updates', () => {
  assert.throws(() => { MINIMAL_DEFAULTS.fontSize = 32; }, TypeError);
  assert.throws(() => { MINIMAL_BACKGROUNDS[0].hex = '#000000'; }, TypeError);
  assert.throws(() => { MINIMAL_TEXT_COLORS.pop(); }, TypeError);
  const first = patchFocusPreferences(MINIMAL_DEFAULTS, { fontSize: 22 });
  const second = readFocusPreferences(null);
  assert.equal(first.fontSize, 22);
  assert.equal(second.fontSize, 16);
});
