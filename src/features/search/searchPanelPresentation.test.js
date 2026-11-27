import test from 'node:test';
import assert from 'node:assert/strict';
import { searchPanelKeyboardAction, searchPanelWindowAction } from './searchPanelKeyboard.js';
import { searchResultPreview, searchResultWindow, searchResultsText, searchResultAtTextOffset } from './searchResultsPresentation.js';
import { searchResultsHeightRange, clampSearchResultsHeight, installSearchResultsResize } from './searchResultsResize.js';
import { tForLocale } from '../../i18n/translate.js';

test('search panel uses Ctrl+Enter on Windows/Linux and Command+Enter on the macOS development host', () => {
  for (const platform of ['Win32', 'Linux x86_64']) {
    assert.equal(searchPanelKeyboardAction({ key: 'Enter' }, platform), 'next');
    assert.equal(searchPanelKeyboardAction({ key: 'Enter', ctrlKey: true }, platform), 'findAll');
    assert.equal(searchPanelKeyboardAction({ key: 'Enter', metaKey: true }, platform), null);
  }
  assert.equal(searchPanelKeyboardAction({ key: 'Enter', metaKey: true }, 'MacIntel'), 'findAll');
  assert.equal(searchPanelKeyboardAction({ key: 'Enter', ctrlKey: true }, 'MacIntel'), null);
  assert.equal(searchPanelKeyboardAction({ key: 'Escape' }, 'Linux'), 'closePanel');
});

test('IME input and unrelated modifiers never execute or close search', () => {
  for (const event of [{ key: 'Enter', isComposing: true }, { key: 'Enter', nativeEvent: { isComposing: true } },
    { key: 'Enter', keyCode: 229 }, { key: 'Escape', isComposing: true }, { key: 'Enter', shiftKey: true },
    { key: 'Enter', altKey: true }, { key: 'Enter', ctrlKey: true, metaKey: true },
    { key: 'Escape', ctrlKey: true }, { key: 'Enter', defaultPrevented: true }]) {
    assert.equal(searchPanelKeyboardAction(event, 'Linux x86_64'), null);
  }
});

function keyboardPage({ modal = false, menu = false, hiddenMenu = false, shadowMenu = false } = {}) {
  const visible = { getBoundingClientRect: () => ({ width: 100, height: 100 }) };
  const window = { getComputedStyle: () => ({ visibility: hiddenMenu ? 'hidden' : 'visible' }) };
  const shadow = { querySelectorAll: selector => selector === '.shadow-root-host' ? [] : [visible] };
  const page = { defaultView: window, querySelectorAll: selector => selector === 'dialog[open]'
    ? modal ? [panel, {}] : [panel] : selector === '.shadow-root-host' ? shadowMenu ? [{ shadowRoot: shadow }] : [] : menu ? [visible] : [] };
  const panel = { ownerDocument: page };
  return panel;
}

test('window shortcuts close or collect from editor focus while ordinary Enter remains in the editor', () => {
  const panel = keyboardPage();
  assert.equal(searchPanelWindowAction({ key: 'Escape' }, panel, 'Linux'), 'closePanel');
  assert.equal(searchPanelWindowAction({ key: 'Enter', ctrlKey: true }, panel, 'Linux'), 'findAll');
  assert.equal(searchPanelWindowAction({ key: 'Enter' }, panel, 'Linux'), null);
});

test('another dialog and visible menus receive Escape and Ctrl+Enter before search', () => {
  for (const options of [{ modal: true }, { menu: true }, { shadowMenu: true }]) {
    const panel = keyboardPage(options);
    assert.equal(searchPanelWindowAction({ key: 'Escape' }, panel, 'Linux'), null);
    assert.equal(searchPanelWindowAction({ key: 'Enter', ctrlKey: true }, panel, 'Linux'), null);
  }
  assert.equal(searchPanelWindowAction({ key: 'Escape' }, keyboardPage({ menu: true, hiddenMenu: true }), 'Linux'), 'closePanel');
});

test('result previews use UTF-16 columns without breaking emoji or extending beyond the line', () => {
  assert.deepEqual(searchResultPreview({ lineText: 'a😀关键词z', startColumn: 4, endColumn: 7 }),
    { before: 'a😀', match: '关键词', after: 'z' });
  assert.deepEqual(searchResultPreview({ lineText: 'a😀z', startColumn: 2, endColumn: 4 }),
    { before: 'a', match: '😀', after: 'z' });
  assert.deepEqual(searchResultPreview({ lineText: 'a😀z', startColumn: 3, endColumn: 4 }),
    { before: 'a😀z', match: '', after: '' });
  assert.deepEqual(searchResultPreview({ lineText: 'abc', startColumn: 3, endColumn: 100 }),
    { before: 'ab', match: 'c', after: '' });
});

test('two thousand collected rows retain the last result while rendering only the visible window', () => {
  const window = searchResultWindow(2000, 1999 * 64 - 100, 180);
  assert.equal(window.end, 2000);
  assert.ok(window.first <= 1999);
  assert.ok(window.end - window.first < 20);
  assert.deepEqual(searchResultWindow(0, 0, 180), { first: 0, end: 0 });
});

test('text view preserves the source three-line header, truncated count, repeated lines and double-click mapping', () => {
  const matches = [{ id: 'first', lineNumber: 2, startColumn: 4, endColumn: 7, lineText: 'a\tb' },
    { id: 'second', lineNumber: 2, startColumn: 8, endColumn: 9, lineText: 'a\tb' }];
  const text = searchResultsText({ totalMatches: 3000, isTruncated: true, matches },
    (key, params) => tForLocale('zh-Hans', key, params));
  assert.equal(text.split('\n').length, 5);
  assert.ok(text.split('\n')[1].includes('3000'));
  assert.ok(text.split('\n')[1].includes('2'));
  assert.equal(searchResultAtTextOffset(text, 0, matches), null);
  const firstOffset = text.split('\n').slice(0, 3).join('\n').length + 1;
  assert.equal(searchResultAtTextOffset(text, firstOffset + 1, matches), matches[0]);
  const secondOffset = text.lastIndexOf('\n') + 1;
  assert.equal(searchResultAtTextOffset(text, secondOffset + 1, matches), matches[1]);
});

test('result panel sizing preserves the editor and remains valid when the window becomes too short', () => {
  assert.deepEqual(searchResultsHeightRange(800), { min: 120, max: 686 });
  assert.equal(clampSearchResultsHeight(900, 800), 686);
  assert.equal(clampSearchResultsHeight(10, 800), 120);
  assert.equal(clampSearchResultsHeight(220, 200), 86);
  assert.deepEqual(searchResultsHeightRange(90), { min: 0, max: 0 });
  assert.equal(clampSearchResultsHeight(220, 90), 0);
});

function surface() {
  const listeners = new Map();
  return {
    addEventListener(name, callback) { const group = listeners.get(name) ?? new Set(); group.add(callback); listeners.set(name, group); },
    removeEventListener(name, callback) { listeners.get(name)?.delete(callback); },
    emit(name, event = {}) { for (const callback of [...(listeners.get(name) ?? [])]) callback(event); },
    count: () => [...listeners.values()].reduce((total, group) => total + group.size, 0),
  };
}

function resizeFixture(overrides = {}) {
  const window = surface(), owner = { ...surface(), defaultView: window }, handle = { ...surface(), ownerDocument: owner };
  const positions = [], captures = new Set();
  let finishes = 0;
  handle.setPointerCapture = id => captures.add(id);
  handle.hasPointerCapture = id => captures.has(id);
  handle.releasePointerCapture = id => { captures.delete(id); handle.emit('lostpointercapture', { pointerId: id }); };
  const stop = installSearchResultsResize({ currentTarget: handle, pointerId: 7, button: 0, isPrimary: true,
    preventDefault() {}, ...overrides }, y => positions.push(y), () => { finishes++; });
  return { window, owner, handle, positions, captures, stop, get finishes() { return finishes; } };
}

test('resize ignores other pointers and records the final release position once', () => {
  const current = resizeFixture();
  current.window.emit('pointermove', { pointerId: 8, clientY: 130, buttons: 1 });
  current.window.emit('pointermove', { pointerId: 7, clientY: 150, buttons: 1 });
  current.window.emit('pointerup', { pointerId: 7, clientY: 160, buttons: 0 });
  assert.deepEqual(current.positions, [150, 160]);
  assert.equal(current.finishes, 1); assert.equal(current.captures.size, 0);
  assert.equal(current.window.count() + current.owner.count() + current.handle.count(), 0);
  current.stop(); assert.equal(current.finishes, 1);
});

test('resize stops and removes all listeners when the panel closes, focus changes or the window resizes', () => {
  for (const [target, event] of [['window', 'pointercancel'], ['window', 'blur'], ['window', 'resize'],
    ['owner', 'visibilitychange'], ['handle', 'lostpointercapture']]) {
    const current = resizeFixture();
    current[target].emit(event, { pointerId: 7 });
    current.window.emit('pointermove', { pointerId: 7, clientY: 400, buttons: 1 });
    assert.deepEqual(current.positions, []); assert.equal(current.finishes, 1);
    assert.equal(current.window.count() + current.owner.count() + current.handle.count(), 0);
  }
  for (const overrides of [{ button: 2 }, { isPrimary: false }]) {
    const current = resizeFixture(overrides); assert.equal(current.stop, null);
    assert.equal(current.window.count() + current.owner.count() + current.handle.count(), 0);
  }
});
