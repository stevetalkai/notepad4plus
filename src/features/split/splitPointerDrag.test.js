import test from 'node:test';
import assert from 'node:assert/strict';
import { installSplitPointerDrag } from './splitPointerDrag.js';
import { primaryEditorRatioFromHandleClientX } from './splitLayout.js';

function target() {
  const listeners = new Map();
  return {
    addEventListener(name, callback) { const list = listeners.get(name) ?? new Set(); list.add(callback); listeners.set(name, list); },
    removeEventListener(name, callback) { listeners.get(name)?.delete(callback); },
    emit(name, event = {}) { for (const callback of [...(listeners.get(name) ?? [])]) callback(event); },
    count: () => [...listeners.values()].reduce((sum, list) => sum + list.size, 0),
  };
}

function fixture() {
  const window = target();
  const owner = { ...target(), defaultView: window };
  const handle = { ...target(), ownerDocument: owner };
  const captures = new Set();
  let capturesSet = 0;
  let capturesReleased = 0;
  let finished = 0;
  const ratios = [];
  handle.setPointerCapture = (id) => { captures.add(id); capturesSet++; };
  handle.hasPointerCapture = (id) => captures.has(id);
  handle.releasePointerCapture = (id) => { captures.delete(id); capturesReleased++; handle.emit('lostpointercapture', { pointerId: id }); };
  const stop = installSplitPointerDrag({ currentTarget: handle, pointerId: 7, clientX: 700 },
    (x) => ratios.push(primaryEditorRatioFromHandleClientX(x, { left: 200, width: 1000 })), () => { finished++; });
  return { window, owner, handle, stop, ratios, get capturesSet() { return capturesSet; },
    get capturesReleased() { return capturesReleased; }, get finished() { return finished; } };
}

test('separator captures its pointer, uses group-relative clamps and applies the final release position once', () => {
  const current = fixture();
  assert.equal(current.capturesSet, 1);
  current.window.emit('pointermove', { pointerId: 7, clientX: 100, buttons: 1 });
  current.window.emit('pointermove', { pointerId: 7, clientX: 1400, buttons: 1 });
  current.window.emit('pointerup', { pointerId: 7, clientX: 800, buttons: 0 });
  assert.deepEqual(current.ratios, [.5, .25, .75, .6]);
  assert.equal(current.finished, 1);
  assert.equal(current.capturesReleased, 1);
  assert.equal(current.window.count() + current.owner.count() + current.handle.count(), 0);
  current.stop();
  assert.equal(current.finished, 1);
});

test('a missing pointer-up followed by released-button movement cancels without changing the ratio', () => {
  const current = fixture();
  current.window.emit('pointermove', { pointerId: 7, clientX: 850, buttons: 1 });
  current.window.emit('pointermove', { pointerId: 7, clientX: 1100, buttons: 0 });
  current.window.emit('pointermove', { pointerId: 7, clientX: 450, buttons: 1 });
  assert.deepEqual(current.ratios, [.5, .65]);
  assert.equal(current.finished, 1);
  assert.equal(current.capturesReleased, 1);
});

test('other pointer IDs cannot resize or finish the active mouse drag', () => {
  const current = fixture();
  current.window.emit('pointermove', { pointerId: 8, clientX: 1100, buttons: 1 });
  current.window.emit('pointerup', { pointerId: 8, clientX: 450 });
  current.window.emit('pointercancel', { pointerId: 8 });
  assert.deepEqual(current.ratios, [.5]);
  assert.equal(current.finished, 0);
  current.stop();
});

test('cancel, blur, visibility and lost capture end tracking and retain the last valid width', () => {
  for (const [surface, name] of [['window', 'pointercancel'], ['window', 'blur'], ['owner', 'visibilitychange'], ['handle', 'lostpointercapture']]) {
    const current = fixture();
    current.window.emit('pointermove', { pointerId: 7, clientX: 900, buttons: 1 });
    current[surface].emit(name, { pointerId: 7 });
    current.window.emit('pointermove', { pointerId: 7, clientX: 400, buttons: 1 });
    assert.deepEqual(current.ratios, [.5, .7]);
    assert.equal(current.finished, 1);
    assert.equal(current.window.count() + current.owner.count() + current.handle.count(), 0);
  }
});
