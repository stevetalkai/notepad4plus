import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, addMatchedDocument, deferred, settle, root, previewUpdate } from './folderReplaceTestSupport.js';
import { canConfirmFolderReplace, folderReplaceExecutionStatus } from './folderReplacePresentation.js';
import { acceptFolderReplaceExecution } from './folderReplaceExecutionState.js';

function resultFor(h, { written = 1, cancelled = false, error = null, uncertain = false, historySaved = true } = {}) {
  const lease = h.store.execution.lease, files = lease.update.files;
  const writtenFiles = files.slice(0, written).map(file => ({ id: file.id, relativePath: file.relativePath, matchCount: file.matchCount,
    documentIds: [...h.session.entries].filter(([, entry]) => entry.metadata.path === file.path).map(([id]) => id) }));
  return { workspaceId: lease.root.id, previewId: lease.previewId, runId: 'run-real', plannedFiles: files.length,
    totalMatches: lease.update.totalMatches, writtenMatches: writtenFiles.reduce((total, file) => total + file.matchCount, 0),
    writtenFiles, failedFiles: uncertain ? [{ id: files[written].id, relativePath: files[written].relativePath,
      uncertain: true, error: { code: 'workspaceChanged', detail: '' } }] : [],
    cancelled, error, historySaved, refreshDirectoryIds: [lease.root.rootId] };
}

async function executionHarness({ counts = [3] } = {}) {
  const h = harness(), events = [], executed = [], reloaded = [];
  h.pages.push((_request, info) => previewUpdate(info, { counts }));
  const id = addMatchedDocument(h);
  h.session.entries.get(id).metadata.version = 'old';
  h.workspace.loadDirectory = async directoryId => { events.push(['tree', directoryId]); return true; };
  h.workspace.refreshIndex = async () => { events.push(['index']); return true; };
  h.platform.executeWorkspaceReplace = async request => { executed.push(request); events.push(['execute']); return resultFor(h, { written: counts.length }); };
  h.session.platform.readDiskDocument = async documentId => {
    reloaded.push(documentId); events.push(['read', documentId]);
    const entry = h.session.entries.get(documentId);
    return { ticket: `ticket-${documentId}`, document: { id: documentId, name: entry.metadata.name,
      path: entry.metadata.path, text: 'replacement body', encoding: 'utf-8', bom: false, version: 'new' } };
  };
  h.session.platform.acceptDiskDocument = async documentId => {
    events.push(['accept', documentId]); const entry = h.session.entries.get(documentId);
    return { id: documentId, name: entry.metadata.name, path: entry.metadata.path, encoding: 'utf-8', bom: false, version: 'new' };
  };
  await h.store.start();
  assert.equal(canConfirmFolderReplace(h.store.getSnapshot()), true);
  return { ...h, id, events, executed, reloaded };
}

test('confirmation really validates again, executes frozen IDs and reloads the original clean model without activating it', async () => {
  const h = await executionHarness(), activeId = h.session.activeId, buffer = h.session.getBuffer(h.id);
  h.session.activate(h.documents.id);
  const result = await h.store.confirm();
  assert.equal(result.writtenFiles.length, 1);
  assert.equal(h.calls.filter(call => call.kind === 'validate').length, 2);
  assert.equal(h.session.getBuffer(h.id), buffer); assert.equal(buffer.getValue(), 'replacement body');
  assert.equal(h.session.entries.get(h.id).metadata.dirty, false);
  assert.equal(h.session.entries.get(h.id).metadata.version, 'new');
  assert.equal(h.session.activeId, h.documents.id); assert.notEqual(h.session.activeId, activeId);
  assert.equal(h.store.getSnapshot().open, false); assert.equal(h.store.getSnapshot().executing, false);
  assert.equal(h.session.autoSavePauseCount, 0); assert.equal(h.session.fileRenamePending, null);
  assert.deepEqual(h.events.map(event => event[0]), ['execute', 'read', 'accept', 'tree', 'index']);
  assert.equal(h.search.getSnapshot().update, null);
});

test('existing saves finish first and new manual saves queue until safe reload, capturing its new text/version', async () => {
  const h = await executionHarness(), saving = deferred(), writing = deferred(), requests = [];
  h.session.platform.saveDocument = request => {
    requests.push(request);
    return requests.length === 1 ? saving.promise : Promise.resolve({ ...h.session.entries.get(h.id).metadata, version: 'saved-new' });
  };
  h.platform.executeWorkspaceReplace = request => { h.executed.push(request); return writing.promise; };
  const firstSave = h.session.save(h.id), executing = h.store.confirm();
  await settle();
  assert.equal(h.executed.length, 0); assert.equal(h.store.getSnapshot().executionPhase, 'preparing');
  assert.equal(h.session.autoSavePauseCount, 1);
  saving.resolve({ ...h.session.entries.get(h.id).metadata, version: 'old' }); await firstSave; await settle();
  assert.equal(h.executed.length, 1);
  const queued = h.session.save(h.id); await settle(); assert.equal(requests.length, 1);
  writing.resolve(resultFor(h)); await executing; await queued;
  assert.equal(requests.length, 2); assert.equal(requests[1].text, 'replacement body'); assert.equal(requests[1].version, 'new');
  assert.equal(h.session.autoSavePauseCount, 0);
});

test('fresh validation rejects unsaved text and never invokes execution', async () => {
  const h = await executionHarness(), validation = deferred();
  h.validations.push(validation.promise);
  const executing = h.store.confirm(); await settle();
  h.session.getBuffer(h.id).setValue('new unsaved edit');
  const lease = h.store.execution.lease;
  validation.resolve({ workspaceId: lease.root.id, previewId: lease.previewId,
    totalMatches: lease.update.totalMatches, fileCount: lease.update.fileCount, verifiedFiles: lease.update.fileCount });
  assert.equal(await executing, null); assert.equal(h.executed.length, 0);
  assert.equal(h.session.getBuffer(h.id).getValue(), 'new unsaved edit');
  assert.equal(h.store.getSnapshot().executionError.localizationKey, 'app.workspace_replace_dirty_tabs_placeholder');
});

test('pending disk reads or mismatched validation cannot grant execution', async () => {
  for (const kind of ['read', 'counts']) {
    const h = await executionHarness();
    if (kind === 'read') h.session.diskReads.add(h.id);
    else h.validations.push({ workspaceId: h.workspace.capture().id, previewId: h.store.getSnapshot().previewId,
      totalMatches: 999, fileCount: 1, verifiedFiles: 1 });
    assert.equal(await h.store.confirm(), null); assert.equal(h.executed.length, 0);
    assert.equal(h.store.getSnapshot().executing, false); assert.equal(canConfirmFolderReplace(h.store.getSnapshot()), false);
  }
});

test('draft query/replacement changes do not alter the retained native confirmation request', async () => {
  const h = await executionHarness(), previewId = h.store.getSnapshot().previewId;
  h.search.setQuery('later query'); h.store.setReplacement('later replacement');
  const result = await h.store.confirm();
  assert.equal(result.previewId, previewId);
  assert.deepEqual(h.executed, [{ workspaceId: h.workspace.capture().id, previewId }]);
  assert.equal(h.store.getSnapshot().executionRequest.search.query, 'needle');
  assert.equal(h.store.getSnapshot().executionRequest.replacement, '');
});

test('cancel keeps real partial results and reloads only IDs actually written', async () => {
  const h = await executionHarness({ counts: [3, 2] }), otherId = addMatchedDocument(h, 1), writing = deferred();
  h.platform.executeWorkspaceReplace = () => writing.promise;
  const executing = h.store.confirm(); await settle(); h.store.cancelExecution(); await settle();
  const result = resultFor(h, { written: 1, cancelled: true, error: { code: 'workspaceSearchCancelled', detail: '' } });
  writing.resolve(result); assert.equal(await executing, h.store.getSnapshot().executionResult);
  assert.equal(h.store.getSnapshot().executionResult.writtenMatches, 3); assert.equal(h.store.getSnapshot().executionResult.cancelled, true);
  assert.deepEqual(h.reloaded, [h.id]); assert.equal(h.session.getBuffer(otherId).getValue(), 'original saved text');
  assert.match(folderReplaceExecutionStatus(h.store.getSnapshot()), /1\/2/);
});

test('new unsaved text while native execution is pending is retained and requests cancellation', async () => {
  const h = await executionHarness(), writing = deferred(); h.platform.executeWorkspaceReplace = () => writing.promise;
  const executing = h.store.confirm(); await settle();
  h.session.getBuffer(h.id).setValue('preserve this edit'); await settle();
  assert.equal(h.store.getSnapshot().cancelRequested, true);
  writing.resolve(resultFor(h, { cancelled: true })); await executing;
  assert.equal(h.session.getBuffer(h.id).getValue(), 'preserve this edit'); assert.deepEqual(h.reloaded, []);
  assert.equal(h.store.getSnapshot().executionRefreshErrors.length, 1);
});

test('new root cancels subsequent work but old real results still reload matching clean entries without clearing new-root results', async () => {
  const h = await executionHarness(), writing = deferred(); h.platform.executeWorkspaceReplace = () => writing.promise;
  const executing = h.store.confirm(); await settle();
  const oldResult = resultFor(h, { cancelled: true }); h.workspace.replaceRoot(root('workspace-b'));
  h.search.publish({ update: { marker: 'new-root-results' } });
  writing.resolve(oldResult); const result = await executing;
  assert.equal(result.workspaceId, oldResult.workspaceId); assert.equal(h.session.getBuffer(h.id).getValue(), 'replacement body');
  assert.equal(h.search.getSnapshot().update.marker, 'new-root-results');
  assert.equal(h.events.some(event => event[0] === 'tree'), false);
});

test('disposing the preview store does not discard a physical result while the document session still lives', async () => {
  const h = await executionHarness(), writing = deferred(); h.platform.executeWorkspaceReplace = () => writing.promise;
  const executing = h.store.confirm(); await settle(); const result = resultFor(h); h.store.dispose();
  writing.resolve(result); assert.equal((await executing).writtenMatches, 3);
  assert.equal(h.session.getBuffer(h.id).getValue(), 'replacement body'); assert.equal(h.session.autoSavePauseCount, 0);
});

test('uncertain failures preserve their editor text and final history failure is distinct from confirmed writes', async () => {
  const h = await executionHarness({ counts: [3, 2] }), otherId = addMatchedDocument(h, 1);
  h.platform.executeWorkspaceReplace = async () => resultFor(h, { written: 1, uncertain: true,
    historySaved: false, error: { code: 'workspaceReplaceBackup', detail: 'history failed' } });
  const result = await h.store.confirm();
  assert.equal(result.writtenMatches, 3); assert.equal(result.historySaved, false);
  assert.equal(result.failedFiles[0].uncertain, true); assert.deepEqual(h.reloaded, [h.id]);
  assert.equal(h.session.getBuffer(otherId).getValue(), 'original saved text');
});

test('transport or result-contract failures report uncertainty without fabricating success or replacing editor text', async () => {
  for (const malformed of [false, true]) {
    const h = await executionHarness();
    h.platform.executeWorkspaceReplace = async () => {
      if (!malformed) throw new Error('invoke disconnected');
      return { ...resultFor(h), writtenMatches: 999 };
    };
    assert.equal(await h.store.confirm(), null); assert.deepEqual(h.reloaded, []);
    assert.equal(h.store.getSnapshot().executionResult, null);
    assert.equal(h.store.getSnapshot().executionError.localizationKey, 'app.workspace_replace_execution_unavailable');
    assert.equal(h.session.getBuffer(h.id).getValue(), 'original saved text'); assert.equal(h.store.getSnapshot().executing, false);
  }
});

test('tree refresh failure preserves the physical write result and releases file/save protection', async () => {
  const h = await executionHarness(); h.workspace.loadDirectory = () => { throw { code: 'workspaceChanged' }; };
  const result = await h.store.confirm();
  assert.equal(result.writtenFiles.length, 1); assert.equal(h.store.getSnapshot().executionTreeErrors.length, 1);
  assert.equal(h.store.getSnapshot().executionRefreshErrors.length, 0); assert.equal(h.store.getSnapshot().executing, false);
  assert.equal(h.session.fileRenamePending, null); assert.equal(h.session.autoSavePauseCount, 0);
});

test('duplicate confirmations share one protected real operation and its result validator rejects duplicate IDs/counts', async () => {
  const h = await executionHarness(), writing = deferred(); h.platform.executeWorkspaceReplace = () => writing.promise;
  const first = h.store.confirm(), second = h.store.confirm(); assert.equal(first, second); await settle();
  const lease = h.store.execution.lease, result = resultFor(h);
  assert.equal(acceptFolderReplaceExecution({ ...result, runId: null }, lease), null);
  assert.equal(acceptFolderReplaceExecution({ ...result, writtenFiles: [{ ...result.writtenFiles[0], documentIds: [h.id, h.id] }] }, lease), null);
  writing.resolve(result); await first;
  assert.equal(h.calls.filter(call => call.kind === 'validate').length, 2);
});
