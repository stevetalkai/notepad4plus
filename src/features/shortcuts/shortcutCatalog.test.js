import test from 'node:test';
import assert from 'node:assert/strict';
import { shortcutSections } from './shortcutCatalog.js';
import { setLocale, getLocalePreference } from '../../i18n/zh-Hans.js';

test('help shows current platform bindings, preserves distinct find actions and excludes unimplemented bindings', () => {
  const previous = getLocalePreference();
  try {
    setLocale('en');
    for (const platform of ['MacIntel', 'Win32', 'Linux x86_64']) {
      const rows = shortcutSections(platform).flatMap(section => section.items);
      const get = id => rows.find(row => row.id === id);
      assert.equal(new Set(rows.map(row => row.id)).size, rows.length);
      assert.equal(get('keyboard-shortcuts').keys, /Mac/.test(platform) ? '⌘⇧/' : 'Ctrl+Shift+/');
      assert.equal(get('previous-bookmark').keys, /Mac/.test(platform) ? '⌘⇧⌥⌃K' : 'Ctrl+Shift+Alt+J');
      assert.notEqual(get('replace').keys, get('workspace-locator').keys);
      for (const id of ['settings', 'sidebar', 'minimap', 'fold-all', 'unfold-all', 'next-tab']) assert.equal(get(id), undefined);
      assert.ok(rows.every(row => row.label && !row.label.startsWith('app.')));
    }
  } finally { setLocale(previous); }
});

test('search matches localized actions, categories and key combinations; empty searches retain every row', () => {
  const previous = getLocalePreference();
  try {
    setLocale('zh-Hans');
    assert.equal(shortcutSections('MacIntel', '  保存  ').flatMap(group => group.items).length, 1);
    assert.equal(shortcutSections('MacIntel', '⌘⇧/')[0].items[0].id, 'keyboard-shortcuts');
    assert.deepEqual(shortcutSections('Win32', '不存在的功能'), []);
    assert.deepEqual(shortcutSections('Win32', '  '), shortcutSections('Win32'));
    setLocale('en');
    assert.equal(shortcutSections('Win32', 'ctrl+shift+/')[0].items[0].id, 'keyboard-shortcuts');
    assert.ok(shortcutSections('Win32', 'bookmarks').every(group => group.id === 'bookmarks'));
  } finally { setLocale(previous); }
});
