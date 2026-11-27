import test from 'node:test';
import assert from 'node:assert/strict';
import { markerFilterScrollState, markerFilterPagePosition } from './markerFilterScroll.js';

test('long translated filters can page both directions and arrows disappear at their respective edges', () => {
  const metrics = { clientWidth: 400, scrollWidth: 1000, scrollLeft: 0 };
  assert.deepEqual(markerFilterScrollState(metrics), { left: 0, maximum: 600, canScrollLeft: false, canScrollRight: true });
  metrics.scrollLeft = markerFilterPagePosition(metrics, 'right');
  assert.equal(metrics.scrollLeft, 320);
  assert.equal(markerFilterScrollState(metrics).canScrollLeft, true);
  metrics.scrollLeft = markerFilterPagePosition(metrics, 'right');
  assert.equal(metrics.scrollLeft, 600); assert.equal(markerFilterScrollState(metrics).canScrollRight, false);
  metrics.scrollLeft = markerFilterPagePosition(metrics, 'left');
  assert.equal(metrics.scrollLeft, 280);
  metrics.scrollLeft = markerFilterPagePosition(metrics, 'left');
  assert.equal(metrics.scrollLeft, 0); assert.equal(markerFilterScrollState(metrics).canScrollLeft, false);
});

test('short filters have no arrows; reduced content clamps old scroll offsets and subpixel edges do not flicker', () => {
  assert.deepEqual(markerFilterScrollState({ clientWidth: 400, scrollWidth: 300, scrollLeft: 200 }),
    { left: 0, maximum: 0, canScrollLeft: false, canScrollRight: false });
  assert.equal(markerFilterScrollState({ clientWidth: 400, scrollWidth: 600, scrollLeft: 400 }).left, 200);
  assert.equal(markerFilterScrollState({ clientWidth: 400, scrollWidth: 600, scrollLeft: .4 }).canScrollLeft, false);
  assert.equal(markerFilterScrollState({ clientWidth: 400, scrollWidth: 600, scrollLeft: 199.6 }).canScrollRight, false);
  assert.equal(markerFilterPagePosition({ clientWidth: 30, scrollWidth: 300, scrollLeft: 0 }, 'right'), 40);
});
