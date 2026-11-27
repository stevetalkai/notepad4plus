import test from 'node:test';
import assert from 'node:assert/strict';
import { desktopEventsFixture as fixture } from './desktopEventsTestSupport.js';

for (const platform of ['Win32', 'Linux x86_64', 'MacIntel']) {
  test(`actual desktop keyboard dispatch owns exactly one numbered entry on ${platform}`, async () => {
    const f = await fixture(platform, true);
    try {
      assert.equal(f.press(), platform === 'MacIntel' ? 0 : 1);
      assert.deepEqual(f.calls, platform === 'MacIntel' ? [] : ['script-slot-9']);
      f.menu('script-menu:["saved",9,"v1"]'); assert.equal(f.calls.at(-1), 'script-menu:["saved",9,"v1"]');
      assert.deepEqual(f.errors, []);
    } finally { f.close(); }
  });
}

test('Windows desktop AltGraph, repeat and composition are not consumed or sent to script actions', async () => {
  const f = await fixture('Win32', true);
  try {
    for (const patch of [{ getModifierState: name => name === 'AltGraph' }, { repeat: true }, { isComposing: true }, { keyCode: 229 }]) assert.equal(f.press(patch), 0);
    assert.deepEqual(f.calls, []);
  } finally { f.close(); }
});

test('macOS browser fallback handles the physical Option digit once and releases all listeners', async () => {
  const f = await fixture('MacIntel', false);
  try { assert.equal(f.press({ key: 'ª' }), 1); assert.deepEqual(f.calls, ['script-slot-9']); }
  finally { f.close(); }
});

test('shortcut help handles Mac desktop Shift+/ and browser keys; Windows/Linux desktop use the native menu', async () => {
  for (const platform of ['MacIntel', 'Win32', 'Linux x86_64']) {
    for (const desktop of [false, true]) {
      const f = await fixture(platform, desktop);
      try {
        const key = { key: '?', code: 'Slash', altKey: false, shiftKey: true };
        const handled = !desktop || platform === 'MacIntel';
        assert.equal(f.press(key), handled ? 1 : 0);
        assert.deepEqual(f.calls, handled ? ['keyboard-shortcuts'] : []);
        for (const patch of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { altKey: true },
          { shiftKey: false }, { ctrlKey: true, metaKey: true }]) {
          assert.equal(f.press({ ...key, ...patch }), 0);
        }
        assert.equal(f.calls.length, handled ? 1 : 0);
        // A separately selected native menu item must still open the same help.
        f.menu('keyboard-shortcuts');
        assert.equal(f.calls.at(-1), 'keyboard-shortcuts');
        assert.equal(f.calls.length, handled ? 2 : 1);
      } finally { f.close(); }
    }
  }
});
