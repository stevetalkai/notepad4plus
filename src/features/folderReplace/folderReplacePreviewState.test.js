import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptReplacePreviewUpdate, dirtyReplacePreviewDocuments, normalizePreviewPath } from './folderReplacePreviewState.js';
import { replacePreviewWindow, isReplacePreviewCloseKey, folderReplaceStatus, folderReplaceError } from './folderReplacePresentation.js';
import { harness, previewUpdate, settle } from './folderReplaceTestSupport.js';

test('Cumulative validation rejects removed, modified, duplicate and regressed summaries', async () => {
  const h = harness(); await h.store.start(); const lease = h.store.lease, previous = h.store.getSnapshot().update;
  const info = h.infos.get(lease.previewId);
  const changed = previewUpdate(info); changed.files[0].changed = false;
  const duplicate = previewUpdate(info, { counts: [3, 4] }); duplicate.files[1].id = duplicate.files[0].id;
  for (const update of [previewUpdate(info, { counts: [] }), changed, duplicate,
    { ...previewUpdate(info), scannedFiles: 0 }, { ...previewUpdate(info), previewId: 'old-session' },
    { ...previewUpdate(info), finished: false }, { ...previewUpdate(info), fileCount: 2 }]) {
    assert.equal(acceptReplacePreviewUpdate(update, lease, previous), null);
  }
});

test('Distinct native IDs may share a lossy Linux display path', async () => {
  const h = harness(); await h.store.start(); const info = h.infos.get(h.store.lease.previewId);
  const update = previewUpdate(info, { counts: [3, 5] }); update.files[1].path = update.files[0].path;
  assert.ok(acceptReplacePreviewUpdate(update, h.store.lease, h.store.getSnapshot().update));
});

test('Dirty matching standardizes paths and respects Linux filename case and literal backslashes', () => {
  const documents = [
    { name: 'windows', path: 'c:\\work\\dir\\..\\file.txt', dirty: true },
    { name: 'linux', path: '/work/dir/../file.txt', dirty: true },
    { name: 'different Linux case', path: '/work/File.txt', dirty: true },
    { name: 'Linux backslash', path: '/work/back\\slash.txt', dirty: true },
    { name: 'clean', path: '/work/file.txt', dirty: false },
  ];
  const session = { getSnapshot: () => ({ documents }) }, files = [{ path: 'C:/WORK/file.txt' }, { path: '/work/file.txt' }];
  assert.deepEqual(dirtyReplacePreviewDocuments(session, files).map(document => document.name), ['windows', 'linux']);
  assert.equal(normalizePreviewPath('/work/back\\slash.txt'), '/work/back\\slash.txt');
});

test('An unbounded native file list uses only a small viewport window', () => {
  const range = replacePreviewWindow(100000, 42000, 360);
  assert.equal(range.height, 4200000); assert.ok(range.end - range.first < 20);
  assert.ok(range.first <= 1000 && range.end >= 1008);
});

test('Preview close keys cover Escape and Windows/Linux Ctrl+W without stealing IME or shifted shortcuts', () => {
  assert.equal(isReplacePreviewCloseKey({ key: 'Escape' }), true);
  assert.equal(isReplacePreviewCloseKey({ key: 'w', ctrlKey: true }, 'Win32'), true);
  assert.equal(isReplacePreviewCloseKey({ key: 'w', ctrlKey: true }, 'Linux x86_64'), true);
  assert.equal(isReplacePreviewCloseKey({ key: 'w', metaKey: true }, 'MacIntel'), true);
  assert.equal(isReplacePreviewCloseKey({ key: 'w', metaKey: true }, 'Linux x86_64'), false);
  assert.equal(isReplacePreviewCloseKey({ key: 'w', ctrlKey: true }, 'MacIntel'), false);
  assert.equal(isReplacePreviewCloseKey({ key: 'w', ctrlKey: true, metaKey: true }, 'MacIntel'), false);
  assert.equal(isReplacePreviewCloseKey({ key: 'w', ctrlKey: true, metaKey: true }, 'Win32'), false);
  assert.equal(isReplacePreviewCloseKey({ key: 'Escape', isComposing: true }), false);
  assert.equal(isReplacePreviewCloseKey({ key: 'w', ctrlKey: true, shiftKey: true }), false);
  assert.equal(isReplacePreviewCloseKey({ key: 'Enter' }), false);
});

test('Status shows native full-text counts and treats cancellation and errors honestly', () => {
  const validation = { workspaceId: 'workspace', previewId: 'preview', totalMatches: 80000, fileCount: 7, verifiedFiles: 7 };
  assert.match(folderReplaceStatus({ validation, update: { finished: true, totalMatches: 80000, fileCount: 7 } }), /80000/);
  assert.ok(folderReplaceStatus({ validation: { ...validation, totalMatches: 0, fileCount: 0, verifiedFiles: 0 },
    update: { finished: true, totalMatches: 0, fileCount: 0 } }));
  assert.equal(folderReplaceStatus({ update: { finished: true, totalMatches: 80000, fileCount: 7 } }), '');
  assert.equal(folderReplaceStatus({ update: { finished: true, totalMatches: 0, fileCount: 0 } }), '');
  assert.equal(folderReplaceStatus({ update: { error: { code: 'failed' } } }), '');
  assert.equal(folderReplaceStatus({ error: { code: 'failed' }, update: { finished: true, totalMatches: 80000, fileCount: 7 } }), '');
  assert.equal(folderReplaceStatus({ update: { finished: false, totalMatches: 80000, fileCount: 7 } }), '');
  assert.ok(folderReplaceStatus({ cancelled: true }));
  assert.ok(folderReplaceError({ localizationKey: 'app.workspace_replace_dirty_tabs_placeholder', params: { names: 'draft.txt' } }).includes('draft.txt'));
});

test('Clearing a stale validation error by editing replacement cannot make the old scan ready or resume it', async () => {
  const h = harness(), error = { code: 'workspaceReplaceChanged', detail: 'file-0.txt' };
  h.validations.push(() => { throw error; }); await h.store.start(); await settle();
  const stale = h.store.getSnapshot(); assert.equal(stale.update.finished, true); assert.equal(stale.validation, null);
  assert.equal(stale.error, error); h.store.setReplacement('new replacement');
  const edited = h.store.getSnapshot(); assert.equal(edited.error, null); assert.equal(edited.validation, null);
  assert.equal(edited.update, stale.update); assert.equal(folderReplaceStatus(edited), '');
  await h.store.readPages(h.store.lease);
  assert.equal(h.calls.filter(call => call.kind === 'page').length, 1);
  assert.equal(h.calls.filter(call => call.kind === 'validate').length, 1);
  const refreshed = await h.store.start(), ready = h.store.getSnapshot();
  assert.equal(ready.update, refreshed); assert.notEqual(ready.update, stale.update); assert.ok(ready.validation);
  assert.notEqual(ready.previewId, stale.previewId); assert.equal(ready.request.replacement, 'new replacement');
  assert.ok(folderReplaceStatus(ready)); assert.equal(h.calls.filter(call => call.kind === 'validate').length, 2);
});

test('A rejected second page keeps partial counts and reports the failure without calling the preview ready or resuming', async () => {
  const h = harness(), error = { code: 'workspaceReplaceUnavailable', detail: 'second page failed' };
  h.pages.push((request, info) => previewUpdate(info, { counts: [600], scanned: 100, finished: false }),
    () => { throw error; });
  await h.store.start(); await settle(); const state = h.store.getSnapshot();
  assert.equal(state.update.totalMatches, 600); assert.equal(state.update.finished, false);
  assert.equal(state.running, false); assert.equal(state.error, error); assert.equal(folderReplaceStatus(state), '');
  assert.ok(folderReplaceError(state.error)); assert.equal(h.calls.filter(call => call.kind === 'page').length, 2);
  assert.equal(h.cancelled.length, 1); h.store.cancel(); await settle();
  assert.equal(h.calls.filter(call => call.kind === 'page').length, 2); assert.equal(h.cancelled.length, 1);
  assert.equal(h.store.getSnapshot().error, error); assert.ok(folderReplaceStatus(h.store.getSnapshot()));
});
