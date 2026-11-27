import test from 'node:test';
import assert from 'node:assert/strict';
import { desktopEventsFixture } from './desktopEventsTestSupport.js';
import { shortcutCases, eventForShortcut, bindingFor, browserGlobalIds } from '../features/shortcuts/shortcutTestCases.js';

for (const platform of ['MacIntel', 'Win32', 'Linux x86_64']) {
  for (const [id, binding] of shortcutCases) {
    test(`${platform}: ${id} native event and keyboard owner`, async () => {
      const f = await desktopEventsFixture(platform, true);
      try {
        const handled = platform === 'MacIntel' && id === 'keyboard-shortcuts';
        assert.equal(f.press(eventForShortcut(bindingFor(binding, platform), platform)), handled ? 1 : 0);
        assert.deepEqual(f.calls, handled ? [id] : []);
        f.calls.length = 0; f.menu(id);
        assert.deepEqual(f.calls, [id]); assert.deepEqual(f.errors, []);
      } finally { f.close(); }
    });
    if (!browserGlobalIds.has(id)) continue;
    test(`${platform}: ${id} browser keyboard dispatches exactly once`, async () => {
      const f = await desktopEventsFixture(platform, false);
      try {
        assert.equal(f.press(eventForShortcut(bindingFor(binding, platform), platform)), 1);
        assert.deepEqual(f.calls, [id]); assert.deepEqual(f.errors, []);
      } finally { f.close(); }
    });
  }
  for (let slot = 1; slot <= 9; slot++) {
    test(`${platform}: script slot ${slot} keyboard ownership`, async () => {
      for (const desktop of [false, true]) {
        const f = await desktopEventsFixture(platform, desktop);
        try {
          const handled = !desktop || platform !== 'MacIntel';
          assert.equal(f.press(eventForShortcut(`Alt+${slot}`, platform)), handled ? 1 : 0);
          assert.deepEqual(f.calls, handled ? [`script-slot-${slot}`] : []);
          f.calls.length = 0;
          f.menu(`script-menu:["saved",${slot},"v1"]`);
          assert.deepEqual(f.calls, [`script-menu:["saved",${slot},"v1"]`]);
        } finally { f.close(); }
      }
    });
  }
}

test('Mac Option-produced characters retain their physical command keys in browser preview', async () => {
  // US keyboard: Option+I → ˆ, Option+F → ƒ, Option+K → ˚.
  for (const [id, binding, key] of [['file-info', 'Alt+I', 'ˆ'], ['replace', 'Alt+F', 'ƒ'],
    ['workspace-locator', 'Shift+Alt+F', 'Ï'], ['toggle-bookmark', 'Alt+K', '˚'],
    ['next-bookmark', 'Shift+Alt+K', '']]) {
    const f = await desktopEventsFixture('MacIntel', false);
    try {
      assert.equal(f.press(eventForShortcut(binding, 'MacIntel', { key })), 1, id);
      assert.deepEqual(f.calls, [id]);
    } finally { f.close(); }
  }
});

test('input method confirmation never runs a browser application shortcut', async () => {
  for (const [id, binding] of shortcutCases.filter(([id]) => browserGlobalIds.has(id))) {
    for (const patch of [{ isComposing: true }, { keyCode: 229 }]) {
      const f = await desktopEventsFixture('MacIntel', false);
      try {
        assert.equal(f.press(eventForShortcut(bindingFor(binding, 'MacIntel'), 'MacIntel', patch)), 0, id);
        assert.deepEqual(f.calls, [], id);
      } finally { f.close(); }
    }
  }
});
