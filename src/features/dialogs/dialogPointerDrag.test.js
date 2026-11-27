import test from 'node:test';
import assert from 'node:assert/strict';
import { installDialogPointerDrag } from './dialogPointerDrag.js';

function surface() {
  const listeners = new Map();
  return {
    addEventListener(name, callback) { const group = listeners.get(name) ?? new Set(); group.add(callback); listeners.set(name, group); },
    removeEventListener(name, callback) { listeners.get(name)?.delete(callback); },
    emit(name, event = {}) { for (const callback of [...(listeners.get(name) ?? [])]) callback(event); },
    listenerCount: () => [...listeners.values()].reduce((total, group) => total + group.size, 0),
  };
}

function fixture(overrides = {}) {
  const window = surface(), owner = { ...surface(), defaultView: window }, handle = { ...surface(), ownerDocument: owner };
  const positions = [], captures = new Set();
  let finishes = 0;
  handle.setPointerCapture = (id) => captures.add(id);
  handle.hasPointerCapture = (id) => captures.has(id);
  handle.releasePointerCapture = (id) => { captures.delete(id); handle.emit('lostpointercapture', { pointerId: id }); };
  const event = { currentTarget: handle, target: { closest: () => null }, pointerId: 7, pointerType: 'mouse',
    button: 0, isPrimary: true, clientX: 100, clientY: 100, preventDefault() {}, ...overrides };
  const stop = installDialogPointerDrag(event, { x: 20, y: 30 }, (position) => positions.push(position), () => { finishes++; });
  return { window, owner, handle, positions, captures, stop, get finishes() { return finishes; } };
}

test('header movement needs 8px and releases at the final pointer position without jumping on small clicks', () => {
  const current = fixture();
  current.window.emit('pointermove', { pointerId: 7, clientX: 104, clientY: 104, buttons: 1 });
  assert.deepEqual(current.positions, []);
  current.window.emit('pointermove', { pointerId: 7, clientX: 106, clientY: 108, buttons: 1 });
  current.window.emit('pointerup', { pointerId: 7, clientX: 120, clientY: 125, buttons: 0 });
  assert.deepEqual(current.positions, [{ x: 26, y: 38 }, { x: 40, y: 55 }]);
  assert.equal(current.finishes, 1); assert.equal(current.captures.size, 0);
  assert.equal(current.window.listenerCount() + current.owner.listenerCount() + current.handle.listenerCount(), 0);
  current.stop(); assert.equal(current.finishes, 1);
});

test('close buttons and nested interactive targets, right clicks and secondary touch pointers never start a drag', () => {
  for (const overrides of [{ target: { closest: () => ({}) } }, { button: 2 }, { isPrimary: false, pointerType: 'touch' }]) {
    const current = fixture(overrides);
    assert.equal(current.stop, null); assert.equal(current.captures.size, 0);
    assert.equal(current.window.listenerCount() + current.owner.listenerCount() + current.handle.listenerCount(), 0);
  }
});

test('touch dragging tolerates missing buttons data and other pointers cannot move or stop it', () => {
  const current = fixture({ pointerType: 'touch' });
  current.window.emit('pointermove', { pointerId: 8, clientX: 140, clientY: 140 });
  current.window.emit('pointerup', { pointerId: 8, clientX: 160, clientY: 160 });
  assert.equal(current.finishes, 0); assert.deepEqual(current.positions, []);
  current.window.emit('pointermove', { pointerId: 7, clientX: 130, clientY: 120, buttons: 0 });
  assert.deepEqual(current.positions, [{ x: 50, y: 50 }]);
  current.window.emit('pointercancel', { pointerId: 7 });
  assert.equal(current.finishes, 1);
});

test('cancel, blur, hidden document, resize and lost capture all stop subsequent movement and release listeners', () => {
  for (const [target, event] of [['window', 'pointercancel'], ['window', 'blur'], ['window', 'resize'],
    ['owner', 'visibilitychange'], ['handle', 'lostpointercapture']]) {
    const current = fixture();
    current.window.emit('pointermove', { pointerId: 7, clientX: 120, clientY: 130, buttons: 1 });
    current[target].emit(event, { pointerId: 7 });
    current.window.emit('pointermove', { pointerId: 7, clientX: 300, clientY: 300, buttons: 1 });
    assert.deepEqual(current.positions, [{ x: 40, y: 60 }]);
    assert.equal(current.finishes, 1); assert.equal(current.captures.size, 0);
    assert.equal(current.window.listenerCount() + current.owner.listenerCount() + current.handle.listenerCount(), 0);
  }
});

test('a missed mouse release ends dragging when the next move has no left button', () => {
  const current = fixture();
  current.window.emit('pointermove', { pointerId: 7, clientX: 120, clientY: 130, buttons: 1 });
  current.window.emit('pointermove', { pointerId: 7, clientX: 300, clientY: 300, buttons: 0 });
  assert.deepEqual(current.positions, [{ x: 40, y: 60 }]); assert.equal(current.finishes, 1);
});
