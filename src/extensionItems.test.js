import test from 'node:test';
import assert from 'node:assert/strict';
import { badgedLabel, guardAllows, itemUsable, registerExtension } from './extensions.js';
import { getThemePack } from './features/themes/themePacks.js';
import { canSelectThemePack } from './features/themes/themeSelection.js';
import { allowedIconPackId, getIconPack } from './features/icons/iconPacks.js';
import { customThemeSource } from './features/themes/customThemes.js';
import { normalizeHTMLDevicePreviewSettings } from './features/htmlPreview/devicePreview.js';
import { nativeMenuLabels } from './platform/menuLabels.js';

// One extension whose items are shown with a badge but may not take effect.
let unlocked = false;
const guarded = [];
const item = id => ({ badge: '★', guard: () => { guarded.push(id); return unlocked; }, usable: () => unlocked });
const pack = { id: 'locked-pack', name: 'Locked', icon: 'star', monacoThemeDark: 'sapphire-dark', monacoThemeLight: 'sapphire-light',
  colors: { fileGroup: [0, 0, 0] }, previewDarkBg: [0, 0, 0], previewDarkFg: [1, 1, 1] };
registerExtension({ id: 'items-test',
  themePacks: [{ ...pack, ...item('theme') }],
  iconPacks: [{ id: 'locked-icons', name: 'Locked', format: 'png', images: {}, iconCornerRatio: 0, iconScaleRatio: 1,
    iconScaleOverrides: {}, ...item('icons') }],
  customThemes: [{ subscribe: () => () => {}, getSnapshot: () => [{ id: 'mine' }], resolve: () => null, ...item('custom') }],
  htmlPreviewDevices: [{ mode: 'tablet', labels: { en: 'Tablet' }, presets: [{ id: 'tab', label: 'Tab', width: 800, height: 1000 }],
    ...item('device') }],
  menuLabels: [{ 'locked-export': { key: 'export_as_html', badge: '★' } }],
});

test('items without the optional fields keep their label, run and apply', () => {
  assert.equal(badgedLabel({}, 'Label'), 'Label');
  assert.equal(badgedLabel(null, 'Label'), 'Label');
  assert.equal(guardAllows({}), true);
  assert.equal(guardAllows(null), true);
  assert.equal(itemUsable({}), true);
});

test('a badge goes before the label and a guard or usable() answer of false stops the item', () => {
  assert.equal(badgedLabel({ badge: '★' }, 'Label'), '★ Label');
  assert.equal(guardAllows({ guard: () => false }), false);
  assert.equal(guardAllows({ guard: () => undefined }), true);
  assert.equal(itemUsable({ usable: () => false }), false);
});

test('a pack, custom theme source or device group that is not usable never takes effect', () => {
  unlocked = false;
  assert.equal(getThemePack('locked-pack').id, 'sapphire');
  assert.equal(canSelectThemePack('locked-pack'), false);
  assert.equal(getIconPack('locked-icons').id, 'builtin');
  assert.equal(allowedIconPackId('locked-icons'), 'builtin');
  assert.deepEqual(customThemeSource().getSnapshot(), []);
  assert.equal(normalizeHTMLDevicePreviewSettings({ mode: 'tablet', width: 800, height: 1000 }).mode, 'responsive');
  unlocked = true;
  assert.equal(getThemePack('locked-pack').id, 'locked-pack');
  assert.equal(allowedIconPackId('locked-icons'), 'locked-icons');
  assert.deepEqual(customThemeSource().getSnapshot(), [{ id: 'mine' }]);
  assert.equal(normalizeHTMLDevicePreviewSettings({ mode: 'tablet', width: 800, height: 1000 }).mode, 'tablet');
  assert.deepEqual(guarded, []);
});

test('native menu labels of extension items may carry a badge', () => {
  const labels = nativeMenuLabels();
  assert.equal(labels['locked-export'], `★ ${labels['export-html']}`);
});
