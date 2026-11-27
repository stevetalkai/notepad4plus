import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { shortcutSections } from './shortcutCatalog.js';
import { shortcutCases, bindingFor } from './shortcutTestCases.js';

const source = await readFile(new URL('../../../src-tauri/src/menu.rs', import.meta.url), 'utf8');
const bindings = new Map([...source.matchAll(/item\(\s*"([\w-]+)",\s*label\([^)]*\),\s*"([^"]+)"/g)]
  .map(([, id, binding]) => [id, binding]));

for (const platform of ['MacIntel', 'Win32', 'Linux x86_64']) {
  test(`${platform}: all 39 help entries match actual native menu shortcuts without collisions`, () => {
    const mac = platform === 'MacIntel', rows = shortcutSections(platform).flatMap(group => group.items);
    assert.deepEqual(rows.map(row => row.id), [...shortcutCases.map(([id]) => id), 'script-slots']);
    const used = new Set();
    for (const [id, original] of shortcutCases) {
      const expected = `CmdOrCtrl+${bindingFor(original, platform)}`;
      if (id === 'select-all') {
        assert.match(source, /PredefinedMenuItem::select_all\(/);
      } else if (id === 'previous-bookmark') {
        assert.match(source, /label\("previous-bookmark",[^)]*\),\s*previous_bookmark_shortcut\(\)/);
        assert.ok(source.includes(mac ? '"Cmd+Shift+Alt+Ctrl+K"' : '"Ctrl+Shift+Alt+J"'));
      } else assert.equal(bindings.get(id), expected, id);
      const display = expected.split('+').map(key => ({ CmdOrCtrl: mac ? '⌘' : 'Ctrl',
        Shift: mac ? '⇧' : 'Shift', Alt: mac ? '⌥' : 'Alt', Ctrl: mac ? '⌃' : 'Ctrl',
        Up: '↑', Down: '↓' })[key] ?? key).join(mac ? '' : '+');
      assert.equal(rows.find(row => row.id === id).keys, display, id);
      assert.equal(used.has(display), false, `conflict: ${id}/${display}`); used.add(display);
    }
    assert.equal(rows.at(-1).keys, mac ? '⌘⌥1–9' : 'Ctrl+Alt+1–9');
    assert.equal(bindings.size, shortcutCases.length - 2); // select-all and platform-specific previous bookmark
  });
}
