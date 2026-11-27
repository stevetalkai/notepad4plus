// Source: fixed main de52d696 search shortcuts; browser preview must keep
// current-file and directory search from handling each other's key events.
import test from 'node:test';
import assert from 'node:assert/strict';
import { folderSearchShortcutAction, searchShortcutAction } from '../../platform/searchShortcuts.js';

const event = overrides => ({ key: 'f', shiftKey: false, ctrlKey: false, metaKey: false, altKey: false,
  isComposing: false, keyCode: 70, ...overrides });

test('directory search accepts only the runtime platform modifier plus Shift+F', () => {
  for (const [platform, modifier] of [['Win32', 'ctrlKey'], ['Linux x86_64', 'ctrlKey'], ['MacIntel', 'metaKey']]) {
    for (const key of ['f', 'F']) {
      const shortcut = event({ [modifier]: true, shiftKey: true, key });
      assert.equal(folderSearchShortcutAction(shortcut, platform), 'workspace-search', `${platform}/${key}`);
      assert.equal(searchShortcutAction(shortcut, platform), null);
    }
    for (const invalid of [{ shiftKey: false }, { altKey: true }, { key: 'g' }, { isComposing: true },
      { keyCode: 229 }, { ctrlKey: true, metaKey: true }, { [modifier]: false }]) {
      assert.equal(folderSearchShortcutAction(event({ [modifier]: true, shiftKey: true, ...invalid }), platform), null,
        `${platform}/${JSON.stringify(invalid)}`);
    }
  }
  assert.equal(folderSearchShortcutAction(event({ ctrlKey: true, shiftKey: true }), 'MacIntel'), null);
  assert.equal(folderSearchShortcutAction(event({ metaKey: true, shiftKey: true }), 'Win32'), null);
});

test('existing current-file shortcuts preserve Find and Replace without triggering directory search', () => {
  for (const [platform, modifier] of [['Win32', 'ctrlKey'], ['Linux', 'ctrlKey'], ['MacIntel', 'metaKey']]) {
    for (const [altKey, action] of [[false, 'find'], [true, 'replace']]) {
      const shortcut = event({ [modifier]: true, altKey });
      assert.equal(searchShortcutAction(shortcut, platform), action);
      assert.equal(folderSearchShortcutAction(shortcut, platform), null);
    }
    for (const invalid of [{ shiftKey: true }, { isComposing: true }, { keyCode: 229 }, { key: 'g' },
      { ctrlKey: true, metaKey: true }, { [modifier]: false }]) {
      assert.equal(searchShortcutAction(event({ [modifier]: true, ...invalid }), platform), null);
    }
  }
});

test('workspace filename lookup shortcut with Alt is not directory content search', () => {
  for (const [platform, modifier] of [['Win32', 'ctrlKey'], ['Linux', 'ctrlKey'], ['MacIntel', 'metaKey']]) {
    const lookup = event({ [modifier]: true, shiftKey: true, altKey: true });
    assert.equal(folderSearchShortcutAction(lookup, platform), null);
    assert.equal(searchShortcutAction(lookup, platform), null);
  }
});
