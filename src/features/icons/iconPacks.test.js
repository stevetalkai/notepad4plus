import test from 'node:test';
import assert from 'node:assert/strict';
import { iconPacks, DEFAULT_ICON_PACK_ID, NON_PIPELINE_ICON_KEYS, getIconPack,
  canSelectIconPack, allowedIconPackId, iconPresentation } from './iconPacks.js';

// The free app has the built-in pack only. Another edition registers its packs
// (images as file URLs) and then imports this file, so they are checked too.
const packs = iconPacks();
const imagePacks = packs.filter(pack => pack.format === 'png');

test('every registered pack can be selected by its exact ID', () => {
  for (const pack of packs) {
    assert.equal(canSelectIconPack(pack.id), true);
    assert.equal(allowedIconPackId(pack.id), pack.id);
  }
});

test('unknown, malformed and display-name IDs use the built-in pack without accepting selection', () => {
  const builtin = packs[0];
  for (const id of ['missing', '../gradient', 'Gradient', 'Builtin', '', null, undefined, {}, ['jelly']]) {
    assert.equal(getIconPack(id), builtin);
    assert.equal(canSelectIconPack(id), false);
    assert.equal(allowedIconPackId(id), DEFAULT_ICON_PACK_ID);
    assert.deepEqual(iconPresentation(id, 'save', 22), { src: null, scale: 1, radius: 0 });
  }
});

test('every available PNG resolves its native scale and rounding at toolbar and settings sizes', () => {
  for (const pack of imagePacks) {
    for (const key of NON_PIPELINE_ICON_KEYS.filter(key => key !== 'more')) {
      for (const size of [22, 24]) {
        const rendered = iconPresentation(pack.id, key, size);
        assert.equal(rendered.src, pack.images[key]);
        assert.equal(rendered.scale, pack.iconCornerRatio > 0 ? 1 : pack.iconScaleRatio);
        assert.equal(rendered.radius, size * pack.iconCornerRatio);
      }
    }
  }
});

test('missing, workflow and unsafe keys cannot create resource paths or crop built-in symbols', () => {
  for (const id of packs.map(pack => pack.id)) {
    for (const key of ['more', 'pipeline-gallery', '../save', 'save.png', '/save', '__proto__', '', null, undefined, ['save']]) {
      assert.deepEqual(iconPresentation(id, key, 22), { src: null, scale: 1, radius: 0 });
    }
  }
  for (const key of NON_PIPELINE_ICON_KEYS) assert.deepEqual(iconPresentation('builtin', key, 22), { src: null, scale: 1, radius: 0 });
});

test('pack metadata, per-key overrides, images and exported key order cannot be mutated', () => {
  for (const pack of packs) {
    assert.throws(() => { pack.name = 'changed'; }, TypeError);
    assert.throws(() => { pack.iconScaleOverrides.save = 5; }, TypeError);
    if (pack.images) assert.throws(() => { pack.images.save = 'changed'; }, TypeError);
  }
  assert.throws(() => { NON_PIPELINE_ICON_KEYS.pop(); }, TypeError);
});
