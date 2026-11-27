import test from 'node:test';
import assert from 'node:assert/strict';
import { adjacentBookmark } from './adjacentBookmark.js';

const rows = [
  { id: '10', documentId: 'ten', relativePath: 'item10.txt', path: '/root/item10.txt', line: 1 },
  { id: '2a', documentId: 'two', relativePath: 'item2.txt', path: '/root/item2.txt', line: 2 },
  { id: '2b', documentId: 'two', relativePath: 'item2.txt', path: '/root/item2.txt', line: 8 },
];
test('adjacent workspace bookmarks use natural relative-path order and wrap in both directions', () => {
  assert.equal(adjacentBookmark(rows, { documentId: 'two', line: 2 }, 1, 'en').id, '2b');
  assert.equal(adjacentBookmark(rows, { documentId: 'two', line: 8 }, 1, 'en').id, '10');
  assert.equal(adjacentBookmark(rows, { documentId: 'ten', line: 1 }, 1, 'en').id, '2a');
  assert.equal(adjacentBookmark(rows, { documentId: 'two', line: 2 }, -1, 'en').id, '10');
  assert.equal(adjacentBookmark(rows, { documentId: 'two', line: 7 }, -1, 'en').id, '2a');
});
test('drafts and outside files start at the first or last workspace row and empty lists do nothing', () => {
  assert.equal(adjacentBookmark(rows, { documentId: 'draft', line: 1 }, 1, 'en').id, '2a');
  assert.equal(adjacentBookmark(rows, { path: '/outside/item2.txt', line: 9 }, -1, 'en').id, '10');
  assert.equal(adjacentBookmark([], { documentId: 'two', line: 2 }, 1, 'en'), null);
});

test('an open panel advances around its selected row even if the editor cursor is elsewhere', () => {
  assert.equal(adjacentBookmark(rows, { documentId: 'two', line: 8 }, 1, 'en', rows[0]).id, '2a');
  assert.equal(adjacentBookmark(rows, { documentId: 'two', line: 1 }, -1, 'en', rows[0]).id, '2b');
});

test('a registered root file without its own bookmarks continues from its path rather than restarting the workspace', () => {
  const target = { documentId: 'five', relativePath: 'item5.txt', path: '/root/item5.txt', line: 2 };
  assert.equal(adjacentBookmark(rows, target, 1, 'en').id, '10');
  assert.equal(adjacentBookmark(rows, target, -1, 'en').id, '2b');
});
