import test from 'node:test';
import assert from 'node:assert/strict';
import { workspaceRows, workspaceTreeKey, workspaceRowWindow } from './workspaceRows.js';

const folder = { id: 'folder', name: '子目录', isDirectory: true };
const file = { id: 'file', name: '正文.txt', isDirectory: false };
const child = { id: 'child', name: '嵌套.txt', isDirectory: false };
const snapshot = (expanded = []) => ({ root: { rootId: 'root' }, expanded: new Set(expanded), directories: {
  root: { entries: [folder, file], loaded: true, total: 201, hasMore: true },
  folder: { entries: [child], loaded: true, total: 1 },
} });

test('visible tree keeps directory order, depth and page positions without revealing collapsed children', () => {
  const state = snapshot();
  assert.deepEqual(workspaceRows(state).map(row => row.id), ['folder', 'file', 'footer:root']);
  state.expanded.add('folder');
  const rows = workspaceRows(state);
  assert.deepEqual(rows.map(row => row.id), ['folder', 'child', 'file', 'footer:root']);
  assert.equal(rows[1].depth, 1);
  assert.equal(rows[1].parentId, 'folder');
  assert.equal(rows[2].position, 2);
  assert.equal(rows[2].siblings, 201);
  assert.deepEqual(workspaceRows({ root: null }), []);
});

test('directory failures keep existing children and use retry instead of a misleading empty page', () => {
  const state = snapshot(['folder']);
  state.directories.folder.error = { code: 'io' };
  state.directories.folder.hasMore = true;
  assert.deepEqual(workspaceRows(state).map(row => row.id), ['folder', 'child', 'footer:folder', 'file', 'footer:root']);
  state.directories.folder.loading = true;
  assert.equal(workspaceRows(state)[2].kind, 'loading');
  assert.equal(workspaceRows(state)[2].id, 'footer:folder');
  assert.equal(workspaceTreeKey(workspaceRows(state), 'footer:folder', state.expanded, 'Enter'), null);
  assert.deepEqual(workspaceTreeKey(workspaceRows(state), 'footer:folder', state.expanded, 'ArrowUp'), { type: 'select', id: 'child' });
  state.directories.folder = { entries: [], total: 0, loaded: true };
  assert.equal(workspaceRows(state)[1].kind, 'empty');
});

test('tree keyboard expands, enters children, returns to parent and clamps without activating status rows', () => {
  const state = snapshot(['folder']);
  const rows = workspaceRows(state);
  assert.deepEqual(workspaceTreeKey(rows, 'folder', state.expanded, 'ArrowRight'), { type: 'select', id: 'child' });
  assert.deepEqual(workspaceTreeKey(rows, 'child', state.expanded, 'ArrowLeft'), { type: 'select', id: 'folder' });
  assert.deepEqual(workspaceTreeKey(rows, 'folder', state.expanded, 'ArrowLeft'), { type: 'activate', id: 'folder' });
  assert.deepEqual(workspaceTreeKey(rows, 'folder', state.expanded, 'ArrowUp'), { type: 'select', id: 'folder' });
  assert.deepEqual(workspaceTreeKey(rows, 'file', state.expanded, 'End'), { type: 'select', id: 'footer:root' });
  assert.deepEqual(workspaceTreeKey(rows, 'footer:root', state.expanded, 'ArrowDown'), { type: 'select', id: 'footer:root' });
  assert.deepEqual(workspaceTreeKey(rows, 'footer:root', state.expanded, 'Enter'), { type: 'activate', id: 'footer:root' });
  assert.equal(workspaceTreeKey(rows, 'folder', state.expanded, 'Escape'), null);
  assert.equal(workspaceTreeKey([{ id: 'empty', kind: 'empty' }], null, new Set(), 'Enter'), null);
  state.expanded.clear();
  assert.deepEqual(workspaceTreeKey(workspaceRows(state), 'folder', state.expanded, 'ArrowRight'), { type: 'activate', id: 'folder' });
});

test('large loaded trees render only the viewport and nearby rows while retaining complete scroll height', () => {
  assert.deepEqual(workspaceRowWindow(10000, 24000, 1080), { first: 992, end: 1053, height: 240000 });
  assert.deepEqual(workspaceRowWindow(1, 0, 1080), { first: 0, end: 1, height: 24 });
  assert.deepEqual(workspaceRowWindow(0, 0, 0), { first: 0, end: 0, height: 0 });
  const end = workspaceRowWindow(401, 401 * 24, 1080);
  assert.equal(end.end, 401);
  assert.equal(end.first <= end.end, true);
});
