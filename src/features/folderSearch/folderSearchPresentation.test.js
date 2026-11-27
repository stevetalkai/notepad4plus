import test from 'node:test';
import assert from 'node:assert/strict';
import { isFolderSearchGlobValid, parseExcludedDirectories, trimFolderSearchQuery,
  parseFolderSearchKeywords, folderSearchRequest } from './folderSearchRequest.js';
import { folderSearchError, folderSearchStatus, extensionGrid, folderResultRows, folderResultWindow } from './folderSearchPresentation.js';
import { folderSearchPanelKey } from './folderSearchPanelKeyboard.js';
import { clampDialogOffset } from '../dialogs/dialogPlacement.js';
import { t } from '../../i18n/zh-Hans.js';

test('glob syntax follows source wildcards, character classes and a single unsplit pattern', () => {
  for (const pattern of ['', '**/*.txt', 'src/**/test?.[ch]', '*.md,*.txt', 'test/', '[!a-c]*', '[]a]*', 'a\\b']) {
    assert.equal(isFolderSearchGlobValid(pattern), true, pattern);
  }
  for (const pattern of ['[', '[ab', '[!]', '[]', '[z-a]']) assert.equal(isFolderSearchGlobValid(pattern), false, pattern);
  assert.deepEqual(parseExcludedDirectories(' A; B；C\n D ;; '), ['A', 'B', 'C', 'D']);
});

test('query trim preserves the exact 26 Foundation whitespace scalars without removing embedded whitespace', () => {
  const points = [0x9, 0xA, 0xB, 0xC, 0xD, 0x20, 0x85, 0xA0, 0x1680, ...Array.from({ length: 12 }, (_, index) => 0x2000 + index),
    0x2028, 0x2029, 0x202F, 0x205F, 0x3000];
  assert.equal(points.length, 26);
  for (const point of points) {
    const whitespace = String.fromCodePoint(point);
    assert.equal(trimFolderSearchQuery(`${whitespace}needle${whitespace}`), 'needle', point.toString(16));
    assert.equal(trimFolderSearchQuery(`one${whitespace}two`), `one${whitespace}two`);
  }
  assert.equal(trimFolderSearchQuery('\uFEFFneedle\uFEFF'), '\uFEFFneedle\uFEFF');
});

test('directory keyword splitting uses 25 whitespace scalars while glob/exclusion boundaries use Foundation26 and retain BOM', () => {
  assert.deepEqual(parseFolderSearchKeywords('\u0085one\u200Btwo\uFEFF three\u0085'), ['one\u200Btwo\uFEFF', 'three']);
  const state = { query: 'one\u0085two\u200Bthree', mode: 'multiKeywordLine', globPattern: '\u0085**/*.txt\u200B',
    selectedExtensions: [], excludedDirectoryNames: '\u0085node_modules\u200B;\uFEFFbuild\uFEFF', fileNameKeywords: '' };
  const valid = folderSearchRequest(state, { id: 'workspace' }, 'directory', true);
  assert.equal(valid.request.mode, 'multiKeywordLine'); assert.equal(valid.request.globPattern, '**/*.txt');
  assert.deepEqual(valid.request.excludedDirectoryNames, ['node_modules', '\uFEFFbuild\uFEFF']);
  assert.equal(folderSearchRequest({ ...state, query: 'one\uFEFFtwo' }, { id: 'workspace' }, 'directory', true)
    .error.localizationKey, 'app.search_multi_keyword_too_few_placeholder');
  assert.equal(folderSearchRequest({ ...state, query: 'one\u200Btwo' }, { id: 'workspace' }, 'directory', true)
    .error.localizationKey, 'app.search_multi_keyword_too_few_placeholder');
  assert.equal(folderSearchRequest({ ...state, query: Array.from({ length: 9 }, (_, index) => `${index}`).join('\u0085') },
    { id: 'workspace' }, 'directory', true).error.localizationKey, 'app.search_multi_keyword_too_many_placeholder');
  assert.equal(folderSearchRequest({ ...state, globPattern: '\uFEFF*.txt\uFEFF' }, { id: 'workspace' }, 'directory', true)
    .request.globPattern, '\uFEFF*.txt\uFEFF');
});

test('the file-type grid reserves its first chip for all types and never grows beyond two rows', () => {
  const extensions = Array.from({ length: 40 }, (_, index) => `type${index}`);
  for (const width of [70, 148, 240, 380]) {
    const layout = extensionGrid(extensions, width);
    assert.ok(layout.columns >= 1); assert.equal(layout.visible.length, layout.columns * 2 - 1);
    assert.equal(layout.hasMore, true);
  }
  assert.deepEqual(extensionGrid(['txt'], 240), { columns: 3, visible: ['txt'], hasMore: false });
});

test('a long paged result list renders bounded rows and pins the correct native file group header', () => {
  const groups = [{ id: 'first', fileName: 'first.txt', matches: Array.from({ length: 500 }, (_, index) => ({ id: `a-${index}` })) },
    { id: 'second', fileName: 'second.txt', matches: Array.from({ length: 500 }, (_, index) => ({ id: `b-${index}` })) }];
  const { rows, headers } = folderResultRows(groups);
  assert.equal(rows.length, 1002); assert.deepEqual(headers, [0, 501]);
  const middle = folderResultWindow(rows, headers, 4000, 300);
  assert.equal(middle.headerIndex, 0); assert.ok(middle.end - middle.first < 30); assert.equal(middle.height, 26052);
  const nextHeader = 501 * 26, nearBoundary = folderResultWindow(rows, headers, nextHeader - 10, 300);
  assert.equal(nearBoundary.headerIndex, 0); assert.equal(nearBoundary.headerTop, nextHeader - 26);
  const after = folderResultWindow(rows, headers, nextHeader + 100, 300);
  assert.equal(after.headerIndex, 501); assert.equal(after.headerTop, nextHeader + 100);
});

test('result status prioritizes running, cancellation, unfinished pages and skipped files', () => {
  const state = { running: true, cancelled: true, update: { finished: false, result: { skippedFileCount: 3 } } };
  assert.equal(folderSearchStatus(state), 'app.workspace_searching');
  state.running = false; assert.equal(folderSearchStatus(state), 'app.folder_search_cancelled');
  state.cancelled = false; assert.equal(folderSearchStatus(state), 'app.folder_search_incomplete');
  state.update.finished = true; assert.equal(folderSearchStatus(state), 'app.folder_search_finished_with_skips');
  state.update.result.skippedFileCount = 0; assert.equal(folderSearchStatus(state), 'app.folder_search_finished');
});

test('null UI errors are absent; local validation notices and native failures use localized strings', () => {
  assert.equal(folderSearchError(null), '');
  assert.equal(folderSearchError({ localizationKey: 'app.batch_glob_invalid_pattern', params: {} }), t('app.batch_glob_invalid_pattern'));
  assert.equal(folderSearchError({ code: 'workspaceSearchCancelled', detail: 'generated English native status' }), t('app.folder_search_cancelled'));
  assert.ok(folderSearchError({ code: 'workspaceSearchRegex', detail: 'generated syntax detail' }).includes('generated syntax detail'));
});

test('Escape and the platform close key only close a focused result panel and yield to other dialogs or menus', () => {
  const inside = { closest: () => null }, outside = { closest: () => null };
  const page = { activeElement: inside, querySelectorAll: () => [panel] };
  const panel = { ownerDocument: page, contains: node => node === inside };
  const event = { key: 'Escape', target: inside, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
  assert.equal(folderSearchPanelKey(event, panel, 'Linux'), true);
  assert.equal(folderSearchPanelKey({ ...event, key: 'w', ctrlKey: true }, panel, 'Win32'), true);
  assert.equal(folderSearchPanelKey({ ...event, key: 'w', metaKey: true }, panel, 'MacIntel'), true);
  assert.equal(folderSearchPanelKey({ ...event, key: 'w', ctrlKey: true }, panel, 'MacIntel'), false);
  assert.equal(folderSearchPanelKey({ ...event, key: 'w', ctrlKey: true, shiftKey: true }, panel, 'Linux'), false);
  page.activeElement = outside; assert.equal(folderSearchPanelKey({ ...event, target: outside }, panel, 'Linux'), false);
  page.activeElement = inside; page.querySelectorAll = () => [panel, {}]; assert.equal(folderSearchPanelKey(event, panel, 'Linux'), false);
  page.querySelectorAll = () => [panel]; inside.closest = () => ({}); assert.equal(folderSearchPanelKey(event, panel, 'Linux'), false);
  inside.closest = () => null; assert.equal(folderSearchPanelKey({ ...event, isComposing: true }, panel, 'Linux'), false);
  assert.equal(folderSearchPanelKey({ ...event, keyCode: 229 }, panel, 'Linux'), false);
});

test('the 580 by 540 result panel stays inside the main window after dragging or shrinking the viewport', () => {
  const position = clampDialogOffset({ x: 10000, y: -10000 }, { width: 580, height: 540 }, { width: 1920, height: 1080 });
  assert.deepEqual(position, { x: 658, y: -258 });
  assert.deepEqual(clampDialogOffset(position, { width: 580, height: 540 }, { width: 620, height: 580 }), { x: 8, y: -8 });
});
