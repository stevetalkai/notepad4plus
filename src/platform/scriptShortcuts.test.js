import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptShortcutAction, scriptShortcutLabel } from './scriptShortcuts.js';

const key = patch => ({ key: '9', code: 'Digit9', ctrlKey: true, metaKey: false, altKey: true,
  shiftKey: false, repeat: false, isComposing: false, ...patch });

test('original macOS and Windows/Linux modifier combinations map all nine numbers', () => {
  for (let slot = 1; slot <= 9; slot++) {
    const value = { key: String(slot), code: `Digit${slot}` };
    assert.equal(scriptShortcutAction(key(value), 'Linux x86_64'), `script-slot-${slot}`);
    assert.equal(scriptShortcutAction(key(value), 'Win32'), `script-slot-${slot}`);
    assert.equal(scriptShortcutAction(key({ ...value, ctrlKey: false, metaKey: true }), 'MacIntel'), `script-slot-${slot}`);
  }
  assert.equal(scriptShortcutLabel(9, 'MacIntel'), '⌘⌥9'); assert.equal(scriptShortcutLabel(9, 'Linux'), 'Ctrl+Alt+9');
});

test('composition, AltGraph, repeat, extra modifiers and unrelated keys remain text input', () => {
  for (const patch of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { shiftKey: true }, { altKey: false },
    { ctrlKey: false }, { metaKey: true }, { getModifierState: name => name === 'AltGraph' }, { key: '0', code: 'Digit0' },
    { key: 'a', code: 'KeyA' }]) assert.equal(scriptShortcutAction(key(patch), 'Linux'), null);
  assert.equal(scriptShortcutAction(key({ metaKey: true }), 'MacIntel'), null);
  assert.equal(scriptShortcutAction(key(), 'MacIntel'), null);
});

test('physical digit keys support Option-modified characters without guessing numeric keypad commands', () => {
  assert.equal(scriptShortcutAction(key({ key: 'ª', ctrlKey: false, metaKey: true }), 'MacIntel'), 'script-slot-9');
  assert.equal(scriptShortcutAction(key({ code: '', key: '4' }), 'Linux'), 'script-slot-4');
  assert.equal(scriptShortcutAction(key({ code: 'Numpad1', key: 'End' }), 'Linux'), null);
});
