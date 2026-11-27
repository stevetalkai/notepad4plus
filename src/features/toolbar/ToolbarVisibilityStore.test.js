import test from 'node:test';
import assert from 'node:assert/strict';
import { ToolbarVisibilityStore } from './ToolbarVisibilityStore.js';

test('compact/restore preserves custom hidden buttons across a restart', () => {
  const values = new Map(), storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  const store = new ToolbarVisibilityStore(storage);
  store.setVisible('history', false); store.setVisible('ai', false); store.toggleCompact();
  assert.equal(store.isVisible('save'), true); assert.equal(store.isVisible('minimap'), false);
  const restored = new ToolbarVisibilityStore(storage); restored.toggleCompact();
  assert.equal(restored.isVisible('history'), false); assert.equal(restored.isVisible('ai'), false);
  assert.equal(restored.isVisible('minimap'), true);
});
test('settings and exit-from-comparison remain reachable when other toolbar buttons are hidden', () => {
  const store = new ToolbarVisibilityStore();
  for (const id of ['settings', 'about', 'compare']) store.setVisible(id, false);
  assert.equal(store.isVisible('settings'), true); assert.equal(store.isVisible('about'), true);
  assert.equal(store.isVisible('compare'), false); assert.equal(store.isVisible('compare', true), true);
});
test('unrecognized saved IDs and unavailable storage never hide required buttons', () => {
  const store = new ToolbarVisibilityStore({ getItem: () => JSON.stringify({ hidden: ['missing', 'settings', 'history'] }), setItem() { throw Error('blocked'); } });
  assert.deepEqual(store.getSnapshot().hidden, ['history']); store.showAll();
  assert.equal(store.isVisible('history'), true);
});
