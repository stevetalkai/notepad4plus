import test from 'node:test';
import assert from 'node:assert/strict';
import { clampDialogOffset } from './dialogPlacement.js';

test('a 420px or 440px panel remains 12px inside all four viewport edges', () => {
  for (const width of [420, 440]) {
    const panel = { width, height: 720 }, viewport = { width: 1920, height: 1080 };
    for (const sign of [-1, 1]) {
      const offset = clampDialogOffset({ x: sign * 5000, y: sign * 5000 }, panel, viewport);
      const left = (viewport.width - panel.width) / 2 + offset.x;
      const top = (viewport.height - panel.height) / 2 + offset.y;
      assert.equal(sign < 0 ? left : viewport.width - left - panel.width, 12);
      assert.equal(sign < 0 ? top : viewport.height - top - panel.height, 12);
    }
  }
});

test('resizing to a narrower viewport brings an already moved panel back within the new edges', () => {
  const moved = clampDialogOffset({ x: 600, y: 150 }, { width: 440, height: 720 }, { width: 1920, height: 1080 });
  const offset = clampDialogOffset(moved, { width: 440, height: 540 }, { width: 800, height: 600 });
  assert.deepEqual(offset, { x: 168, y: 18 });
  assert.equal((800 - 440) / 2 + offset.x + 440, 788);
  assert.equal((600 - 540) / 2 + offset.y + 540, 588);
});

test('drag translation rounds half pixels away from zero like Swift and oversized panels stay centred', () => {
  assert.deepEqual(clampDialogOffset({ x: -20.5, y: 30.5 }, { width: 420, height: 200 }, { width: 800, height: 600 }),
    { x: -21, y: 31 });
  assert.deepEqual(clampDialogOffset({ x: 1000, y: -1000 }, { width: 440, height: 720 }, { width: 400, height: 600 }),
    { x: 0, y: 0 });
  assert.deepEqual(clampDialogOffset({ x: 0, y: 0 }, { width: 420, height: 200 }, { width: 800, height: 600 }),
    { x: 0, y: 0 });
});
