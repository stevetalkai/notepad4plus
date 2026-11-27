import test from 'node:test';
import assert from 'node:assert/strict';
import { aspectFitRect, beginDrag, croppedPixelSize, heightForWidth, numericText, rotatedSize, sliderRange, updateDrag,
  widthForHeight } from './imageEditGeometry.js';

const display = { x: 16, y: 16, width: 400, height: 200 };

test('sizes follow the crop aspect ratio, rotation and the original five-digit fields', () => {
  assert.deepEqual(rotatedSize(1200, 800, 1), { width: 800, height: 1200 });
  assert.deepEqual(aspectFitRect({ width: 800, height: 400 }, { x: 16, y: 16, width: 688, height: 328 }),
    { x: 32, y: 16, width: 656, height: 328 });
  const cropped = croppedPixelSize({ width: 1000, height: 500 }, { x: 0, y: 0, width: 0.5, height: 1 });
  assert.deepEqual(cropped, { width: 500, height: 500 });
  assert.equal(heightForWidth(250, cropped), 250);
  assert.equal(widthForHeight(80, { width: 1600, height: 400 }), 320);
  assert.equal(numericText('12a345678'), '12345');
  assert.deepEqual(sliderRange(698, { width: 100, height: 50 }), { min: 32, max: 698 });
});

test('dragging draws, moves and resizes a box that stays inside the image', () => {
  assert.equal(updateDrag(beginDrag({ x: 20, y: 20 }, null, display), { x: 30, y: 30 }, display), null, 'below 24 px');
  const created = updateDrag(beginDrag({ x: 16, y: 16 }, null, display), { x: 216, y: 116 }, display);
  assert.deepEqual(created, { x: 0, y: 0, width: 0.5, height: 0.5 });
  const move = beginDrag({ x: 100, y: 60 }, created, display);
  assert.equal(move.mode, 'move');
  assert.deepEqual(updateDrag(move, { x: 900, y: 900 }, display), { x: 0.5, y: 0.5, width: 0.5, height: 0.5 });
  const resize = beginDrag({ x: 216, y: 116 }, created, display);
  assert.deepEqual([resize.mode, resize.handle], ['resize', 'bottomRight']);
  const smallest = updateDrag(resize, { x: 0, y: 0 }, display);
  assert.equal(smallest.width * display.width, 24); assert.equal(smallest.height * display.height, 24);
  // Like the original, a drag starting in the margin begins at the nearest image edge.
  assert.deepEqual(beginDrag({ x: 2, y: 2 }, null, { ...display, x: 50, y: 50 }), { mode: 'create', startPoint: { x: 50, y: 50 } });
});
