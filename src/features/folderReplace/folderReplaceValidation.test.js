import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptFolderReplaceValidation } from './folderReplaceValidation.js';
import { folderReplaceStatus } from './folderReplacePresentation.js';
import { addMatchedDocument, deferred, harness, previewUpdate, root, settle } from './folderReplaceTestSupport.js';

function validation(h, patch = {}) {
  const update = h.store.getSnapshot().update;
  return { workspaceId: update.workspaceId, previewId: update.previewId, totalMatches: update.totalMatches,
    fileCount: update.fileCount, verifiedFiles: update.fileCount, ...patch };
}

test('Completed scan stays running and scanning until mandatory native byte validation succeeds', async () => {
  const h = harness(), waiting = deferred(); h.validations.push(() => waiting.promise);
  const start = h.store.start(); await settle(); const checking = h.store.getSnapshot();
  assert.equal(checking.update.finished, true); assert.equal(checking.running, true); assert.equal(checking.validation, null);
  assert.ok(folderReplaceStatus(checking)); assert.deepEqual(h.calls.map(call => call.kind), ['start', 'page', 'validate']);
  const verified = validation(h); waiting.resolve(verified); await start;
  const ready = h.store.getSnapshot(); assert.equal(ready.running, false); assert.deepEqual(ready.validation, verified);
  assert.ok(Object.isFrozen(ready.validation)); assert.equal(ready.error, null); assert.ok(folderReplaceStatus(ready));
  assert.deepEqual(h.calls[2].request, { workspaceId: root().id, previewId: ready.previewId });
});

test('No-match preview still makes a real validation request and requires a verified zero-file plan', async () => {
  const h = harness(); h.pages.push((request, info) => previewUpdate(info, { counts: [], scanned: 19 }));
  await h.store.start(); assert.equal(h.calls.filter(call => call.kind === 'validate').length, 1);
  assert.deepEqual(h.store.getSnapshot().validation, { workspaceId: root().id, previewId: 'preview-1',
    totalMatches: 0, fileCount: 0, verifiedFiles: 0 });
});

test('All match files are verified even when replacement would not change their text', async () => {
  const h = harness(); h.pages.push((request, info) => {
    const update = previewUpdate(info, { counts: [2, 8] }); update.files.forEach(file => { file.changed = false; }); return update;
  });
  await h.store.start(); assert.equal(h.store.getSnapshot().validation.verifiedFiles, 2);
});

for (const patch of [{ previewId: 'another-preview' }, { workspaceId: 'another-workspace' }, { totalMatches: 99 },
  { fileCount: 2 }, { verifiedFiles: 0 }, { verifiedFiles: 1.5 }, { totalMatches: -1 }]) {
  test(`Mismatched native validation is rejected: ${JSON.stringify(patch)}`, async () => {
    const h = harness(); h.validations.push(() => validation(h, patch));
    assert.equal(await h.store.start(), null); await settle(); const state = h.store.getSnapshot();
    assert.equal(state.update.totalMatches, 3); assert.equal(state.validation, null); assert.equal(state.running, false);
    assert.equal(state.error.code, 'workspaceReplaceUnavailable'); assert.equal(folderReplaceStatus(state), '');
    assert.equal(h.cancelled.length, 1); assert.equal(h.store.lease.acceptPages, false);
  });
}

test('DTO validator rejects incomplete, cancelled or failed plans and has no success fallback', async () => {
  const h = harness(); await h.store.start(); const update = h.store.getSnapshot().update, good = validation(h);
  for (const value of [null, {}, { ...good, verifiedFiles: undefined }]) {
    assert.equal(acceptFolderReplaceValidation(value, h.store.lease, update), null);
  }
  for (const plan of [{ ...update, finished: false }, { ...update, cancelled: true },
    { ...update, error: { code: 'failed', detail: 'failed' } }]) {
    assert.equal(acceptFolderReplaceValidation(good, h.store.lease, plan), null);
  }
  const missing = harness(); delete missing.platform.validateWorkspaceReplacePreview;
  assert.equal(await missing.store.start(), null); assert.equal(missing.store.getSnapshot().validation, null);
  assert.ok(missing.store.getSnapshot().error); assert.equal(folderReplaceStatus(missing.store.getSnapshot()), '');
});

test('Native stale-byte failure preserves the known scan but cannot show ready or resume it', async () => {
  const h = harness(), error = { code: 'workspaceReplaceChanged', detail: 'file-0.txt' };
  h.validations.push(() => { throw error; }); await h.store.start(); await settle(); const state = h.store.getSnapshot();
  assert.equal(state.update.totalMatches, 3); assert.equal(state.update.finished, true); assert.equal(state.error, error);
  assert.equal(state.validation, null); assert.equal(state.running, false); assert.equal(folderReplaceStatus(state), '');
  assert.equal(h.store.lease.acceptPages, false); assert.equal(h.cancelled.length, 1);
  await h.store.readPages(h.store.lease); assert.equal(h.calls.filter(call => call.kind === 'page').length, 1);
});

for (const action of ['cancel', 'close', 'dispose', 'rootChange', 'closing', 'scopeChange', 'restore']) {
  test(`Delayed validation cannot revive a ${action} preview`, async () => {
    const h = harness(), waiting = deferred(); h.validations.push(() => waiting.promise);
    const start = h.store.start(); await settle(); const good = validation(h);
    if (action === 'cancel') h.store.cancel();
    if (action === 'close') h.store.closePreview();
    if (action === 'dispose') h.store.dispose();
    if (action === 'rootChange') h.workspace.replaceRoot(root('workspace-b'));
    if (action === 'closing') { h.workspace.closing = true; h.workspace.publish(); h.workspace.closing = false; h.workspace.publish(); }
    if (action === 'scopeChange') h.search.publish({ scope: { directoryId: 'another', name: 'another', path: '/another' } });
    if (action === 'restore') { h.session.restoring = true; h.session.publish(); h.session.restoring = false; h.session.publish(); }
    waiting.resolve(good); assert.equal(await start, null); await settle(); const state = h.store.getSnapshot();
    assert.equal(state.validation, null); assert.equal(state.running, false); assert.equal(h.cancelled.length, 1);
    assert.equal(state.open, action === 'cancel'); if (action === 'cancel') assert.equal(state.cancelled, true);
  });
}

test('An affected tab becoming dirty while validation is pending withdraws the plan and ignores success', async () => {
  const h = harness(), id = addMatchedDocument(h), waiting = deferred(); h.validations.push(() => waiting.promise);
  const start = h.store.start(); await settle(); const good = validation(h);
  h.session.getBuffer(id).setValue('new unsaved text'); waiting.resolve(good); await start; await settle();
  const state = h.store.getSnapshot(); assert.equal(state.open, false); assert.equal(state.update, null);
  assert.equal(state.validation, null); assert.equal(state.error.params.names, 'file-0.txt'); assert.equal(h.cancelled.length, 1);
});

test('Post-await validation checks live dirty metadata again even without an intervening subscription event', async () => {
  const h = harness(), id = addMatchedDocument(h), waiting = deferred(); h.validations.push(() => waiting.promise);
  const start = h.store.start(); await settle(); const good = validation(h);
  h.session.getSnapshot().documents.find(document => document.id === id).dirty = true;
  waiting.resolve(good); await start; assert.equal(h.store.getSnapshot().open, false);
  assert.equal(h.store.getSnapshot().error.params.names, 'file-0.txt'); assert.equal(h.store.getSnapshot().validation, null);
});

test('Old delayed validation cannot overwrite a successful newer preview', async () => {
  const h = harness(), waiting = deferred(); h.validations.push(() => waiting.promise);
  const oldStart = h.store.start(); await settle(); const old = validation(h);
  h.search.setQuery('fresh'); const newUpdate = await h.store.start(); const current = h.store.getSnapshot();
  waiting.resolve(old); await oldStart; await settle();
  assert.equal(h.store.getSnapshot().validation, current.validation); assert.equal(h.store.getSnapshot().request.search.query, 'fresh');
  assert.equal(h.store.getSnapshot().update, newUpdate); assert.equal(h.store.getSnapshot().running, false);
});

test('Runtime failure and native cancellation never trigger validation', async () => {
  for (const options of [{ cancelled: true }, { error: { code: 'workspaceReplaceOutputTooLarge', detail: 'too large' } }]) {
    const h = harness(); h.pages.push((request, info) => previewUpdate(info, options));
    await h.store.start(); assert.equal(h.calls.filter(call => call.kind === 'validate').length, 0);
    assert.equal(h.store.getSnapshot().validation, null);
  }
});
