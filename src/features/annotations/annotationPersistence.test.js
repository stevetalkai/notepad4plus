import test from 'node:test';
import assert from 'node:assert/strict';
import { AnnotationPersistence, BOOKMARK_STORAGE_KEY, LINE_MARKER_STORAGE_KEY } from './annotationPersistence.js';
import { LINE_MARKER_STYLES } from './lineMarkerStyles.js';
import { memoryStorage } from './annotationTestSupport.js';

test('six line marker styles have unique IDs and six-digit colours', () => {
  assert.equal(LINE_MARKER_STYLES.length, 6);
  assert.equal(new Set(LINE_MARKER_STYLES.map(style => style.id)).size, 6);
  for (const style of LINE_MARKER_STYLES) assert.match(style.hex, /^#[0-9A-F]{6}$/i);
});

test('only workspace records survive a fresh instance and serialized fields match main JSON', () => {
  const storage = memoryStorage(); const first = new AnnotationPersistence({ storage });
  const workspace = { path: '/work/a.txt', workspaceRoot: '/work' };
  first.set(workspace, { bookmarks: [{ line: 2, previewText: '  two  ' }], markers: [{ line: 3, styleId: 'red', previewText: 'three' }] });
  first.set({ path: '/outside.txt' }, { bookmarks: [1], markers: [] });
  first.set({ path: null }, { bookmarks: [1], markers: [] });
  assert.deepEqual(JSON.parse(storage.getItem(BOOKMARK_STORAGE_KEY)), { workspaceBookmarks: {
    '/work': { '/work/a.txt': [{ line: 2, previewText: 'two' }] },
  } });
  assert.deepEqual(JSON.parse(storage.getItem(LINE_MARKER_STORAGE_KEY)), { workspaceMarkers: {
    '/work': { '/work/a.txt': [{ line: 3, styleID: 'red', previewText: 'three' }] },
  } });
  const restarted = new AnnotationPersistence({ storage });
  assert.equal(restarted.get(workspace).bookmarks.length, 1);
  assert.equal(restarted.get({ path: '/outside.txt' }).bookmarks.length, 0);
  assert.equal(restarted.get({ path: null }).bookmarks.length, 0);
});

test('legacy line arrays become green, invalid lines are excluded and duplicate markers keep the last colour', () => {
  const storage = memoryStorage({ [LINE_MARKER_STORAGE_KEY]: JSON.stringify({ workspaceMarkers: {
    '/work': { '/work/old': [3, -1, 3, 1], '/work/new': [
      { line: 2, styleID: 'red', previewText: 'first' },
      { line: 2, styleID: 'blue', previewText: '  last\n' },
      { line: 5, styleID: 'unknown' }, { line: 1.5, styleID: 'red' },
    ] },
  } }) });
  const value = new AnnotationPersistence({ storage });
  assert.deepEqual(value.get({ path: '/work/old', workspaceRoot: '/work' }).markers,
    [{ line: 1, styleId: 'green', previewText: '' }, { line: 3, styleId: 'green', previewText: '' }]);
  assert.deepEqual(value.get({ path: '/work/new', workspaceRoot: '/work' }).markers,
    [{ line: 2, styleId: 'blue', previewText: 'last' }, { line: 5, styleId: 'green', previewText: '' }]);
  value.save();
  assert.equal(typeof JSON.parse(storage.getItem(LINE_MARKER_STORAGE_KEY)).workspaceMarkers['/work']['/work/old'][0], 'object');
});

test('path migration replaces destination records and clearing the last file removes its workspace key', () => {
  const value = new AnnotationPersistence({ storage: memoryStorage() });
  const old = { path: '/work/old', workspaceRoot: '/work' }, next = { path: '/work/new', workspaceRoot: '/work' };
  value.set(old, { bookmarks: [2], markers: [{ line: 3, styleId: 'green' }] });
  value.set(next, { bookmarks: [99], markers: [] });
  value.move(old, next);
  assert.deepEqual(value.get(next).bookmarks.map((b) => b.line), [2]);
  assert.equal(value.get(old).bookmarks.length, 0);
  value.set(next, { bookmarks: [], markers: [] });
  assert.deepEqual(value.exportWorkspaceState(), { bookmarks: { workspaceBookmarks: {} }, markers: { workspaceMarkers: {} } });
});

test('storage read/write failures retain usable in-memory records and expose an explicit warning', () => {
  const value = new AnnotationPersistence({ storage: { getItem() { throw new Error('read'); }, setItem() { throw new Error('write'); } } });
  assert.equal(value.warning.message, 'read');
  const identity = { path: '/work/a', workspaceRoot: '/work' };
  value.set(identity, { bookmarks: [1], markers: [] });
  assert.equal(value.warning.message, 'write');
  assert.equal(value.get(identity).bookmarks[0].line, 1);
});
