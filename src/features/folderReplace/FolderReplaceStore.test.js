import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, previewUpdate, deferred, root, settle, addMatchedDocument } from './folderReplaceTestSupport.js';

test('Free standard preview freezes the full request and replacement without touching documents or directory search', async () => {
  const h = harness(), before = h.session.getSnapshot(), active = h.session.activeId;
  h.search.setQuery('\u0085\u200Bneedle \n'); h.search.setMatchCase(true); h.search.setWholeWord(true);
  h.search.setGlobPattern('**/*.txt'); h.search.setFileNameKeywords('one;two'); h.search.setIncludeHiddenFiles(true);
  h.search.publish({ selectedExtensions: ['txt'] }); h.search.setExcludedDirectoryNames('.git； build\nnode_modules');
  h.store.setReplacement(' replacement ');
  const update = await h.store.start(), state = h.store.getSnapshot(), request = state.request;
  assert.equal(update.totalMatches, 3); assert.equal(state.running, false); assert.equal(state.open, true);
  assert.deepEqual(request.search, { workspaceId: root().id, directoryId: root().rootId, query: 'needle',
    matchCase: true, wholeWord: true, isRegex: false, mode: 'standard', selectedExtensions: ['txt'],
    globPattern: '**/*.txt', fileNameKeywords: 'one;two', includeHiddenFiles: true,
    excludedDirectoryNames: ['.git', 'build', 'node_modules'] });
  assert.equal(request.replacement, ' replacement ');
  assert.ok(Object.isFrozen(request)); assert.ok(Object.isFrozen(request.search.selectedExtensions));
  h.search.setQuery('new query'); h.search.setRegex(true); h.search.setGlobPattern('*.js'); h.store.setReplacement('new body');
  assert.equal(state.request, h.store.getSnapshot().request); assert.equal(request.replacement, ' replacement ');
  assert.equal(request.search.query, 'needle'); assert.equal(h.session.getSnapshot(), before); assert.equal(h.session.activeId, active);
});

test('Preview automatically scans every page and preserves native full-text and zero-width counts beyond 500 matches', async () => {
  const h = harness();
  h.search.setRegex(true); h.search.setQuery('(?=needle)|needle\nneedle');
  h.pages.push((request, info) => previewUpdate(info, { counts: [12001], scanned: 100, finished: false }),
    (request, info) => previewUpdate(info, { counts: [12001, 5555], scanned: 200, finished: false }),
    (request, info) => previewUpdate(info, { counts: [12001, 5555, 98765], scanned: 206 }));
  const update = await h.store.start();
  assert.equal(update.totalMatches, 116321); assert.equal(update.fileCount, 3);
  assert.equal(h.calls.filter(call => call.kind === 'page').length, 3);
  assert.ok(Object.isFrozen(update.files[0])); assert.deepEqual(Object.keys(h.calls[1].request).sort(), ['previewId', 'workspaceId']);
});

test('Native ICU syntax is not rejected by JavaScript regex parsing', async () => {
  const h = harness(); h.search.setRegex(true); h.search.setQuery('a++');
  await h.store.start(); assert.equal(h.calls[0].request.search.query, 'a++');
});

test('Invalid query or glob retains an old ready preview without starting or cancelling native work', async () => {
  const h = harness(); await h.store.start(); const before = h.store.getSnapshot();
  h.search.setQuery('\u0085\u200B \n'); assert.equal(await h.store.start(), null);
  assert.equal(h.store.getSnapshot().request, before.request); assert.equal(h.store.getSnapshot().update, before.update);
  assert.equal(h.store.getSnapshot().open, true); assert.equal(h.calls.length, 3); assert.equal(h.cancelled.length, 0);
  h.search.setQuery('needle'); h.search.setGlobPattern('[bad'); await h.store.start();
  assert.equal(h.store.getSnapshot().update, before.update); assert.equal(h.calls.length, 3); assert.equal(h.cancelled.length, 0);
});

test('Rejected native regex keeps the old ready preview and navigation-free summaries', async () => {
  const h = harness(); await h.store.start(); const before = h.store.getSnapshot();
  const failure = { code: 'workspaceSearchRegex', detail: 'invalid expression' };
  h.search.setRegex(true); h.search.setQuery('['); h.starts.push(() => { throw failure; });
  assert.equal(await h.store.start(), null);
  const after = h.store.getSnapshot(); assert.equal(after.request, before.request); assert.equal(after.update, before.update);
  assert.equal(after.open, true); assert.equal(after.error, failure); assert.equal(after.starting, false); assert.equal(h.cancelled.length, 0);
});

test('First rejected start closes its provisional preview and reports the error', async () => {
  const h = harness(); h.starts.push(() => { throw { code: 'workspaceSearchRegex', detail: 'bad' }; });
  await h.store.start(); assert.equal(h.store.getSnapshot().open, false);
  assert.equal(h.store.getSnapshot().request, null); assert.equal(h.store.getSnapshot().error.code, 'workspaceSearchRegex');
});

test('Successful start cancels only the old independent preview after native validation', async () => {
  const h = harness(); await h.store.start(); const old = h.store.getSnapshot().previewId, waiting = deferred();
  h.starts.push(() => waiting.promise); const start = h.store.start(); await settle();
  assert.equal(h.cancelled.length, 0); assert.equal(h.store.getSnapshot().previewId, old);
  waiting.resolve({ ...h.infos.get(old), previewId: 'new-preview' });
  h.pages.push(() => previewUpdate({ ...h.infos.get(old), previewId: 'new-preview' }));
  await start; await settle();
  assert.deepEqual(h.cancelled, [{ workspaceId: root().id, previewId: old }]);
  assert.equal(h.store.getSnapshot().previewId, 'new-preview');
});

test('Multi-keyword modes refuse replacement even if called directly', async () => {
  const h = harness(); h.search.selectMode('multiKeywordLine');
  await h.store.start(); assert.equal(h.calls.length, 0);
  assert.equal(h.store.getSnapshot().error.localizationKey, 'app.search_multi_keyword_replace_disabled');
});

test('An already dirty affected tab blocks all summaries, including changed=false files', async () => {
  const h = harness(), id = addMatchedDocument(h, 0, true), buffer = h.session.getBuffer(id), text = buffer.getValue();
  h.pages.push((request, info) => { const update = previewUpdate(info); update.files[0].changed = false; return update; });
  await h.store.start(); await settle();
  assert.equal(h.store.getSnapshot().open, false); assert.equal(h.store.getSnapshot().update, null);
  assert.equal(h.store.getSnapshot().error.params.names, 'file-0.txt');
  assert.equal(buffer.getValue(), text); assert.equal(h.session.entries.get(id).metadata.dirty, true); assert.equal(h.cancelled.length, 1);
});

test('Dirty error includes only the first three tab names followed by an ellipsis', async () => {
  const h = harness(); for (let index = 0; index < 4; index++) addMatchedDocument(h, index, true);
  h.pages.push((request, info) => previewUpdate(info, { counts: [1, 1, 1, 1] }));
  await h.store.start(); assert.equal(h.store.getSnapshot().error.params.names, 'file-0.txt, file-1.txt, file-2.txt…');
});

test('A dirty untitled or unrelated document does not block a preview', async () => {
  const h = harness(); h.documents.buffer.setValue('untitled draft');
  h.session.add({ id: 'outside', path: '/outside.txt', name: 'outside.txt', text: 'saved' });
  h.session.getBuffer('outside').setValue('unrelated changes');
  await h.store.start(); assert.equal(h.store.getSnapshot().open, true); assert.equal(h.store.getSnapshot().error, null);
});

test('An affected tab becoming dirty during scan withdraws the preview and ignores a late page', async () => {
  const h = harness(), id = addMatchedDocument(h), waiting = deferred();
  h.pages.push((request, info) => previewUpdate(info, { scanned: 100, finished: false }), () => waiting.promise);
  const start = h.store.start(); await settle(); const info = [...h.infos.values()][0];
  assert.equal(h.store.getSnapshot().running, true); h.session.getBuffer(id).setValue('edited during scan');
  assert.equal(h.store.getSnapshot().open, false);
  waiting.resolve(previewUpdate(info, { counts: [3, 4], scanned: 200 })); await start; await settle();
  assert.equal(h.store.getSnapshot().update, null); assert.equal(h.store.getSnapshot().error.params.names, 'file-0.txt');
  assert.equal(h.cancelled.length, 1);
});

test('An affected tab becoming dirty after ready withdraws the preview without changing text or undo version', async () => {
  const h = harness(), id = addMatchedDocument(h); await h.store.start();
  const buffer = h.session.getBuffer(id); buffer.setValue('new unsaved body'); const version = buffer.getAlternativeVersionId();
  assert.equal(h.store.getSnapshot().open, false); assert.equal(h.store.getSnapshot().update, null);
  assert.equal(buffer.getAlternativeVersionId(), version); assert.equal(buffer.getValue(), 'new unsaved body');
});

test('Cancelling retains accepted partial summaries but never resumes or accepts late results', async () => {
  const h = harness(), waiting = deferred();
  h.pages.push((request, info) => previewUpdate(info, { scanned: 100, finished: false }), () => waiting.promise);
  const start = h.store.start(); await settle(); const before = h.store.getSnapshot().update;
  h.store.cancel(); h.store.cancel(); waiting.resolve(previewUpdate([...h.infos.values()][0], { scanned: 200 }));
  await start; await settle(); assert.equal(h.store.getSnapshot().update, before);
  assert.equal(h.store.getSnapshot().cancelled, true); assert.equal(h.store.getSnapshot().running, false);
  assert.equal(h.store.getSnapshot().open, true); assert.equal(h.cancelled.length, 1);
});

for (const action of ['close', 'dispose', 'rootChange', 'closing', 'sessionRestore', 'workspaceRestore', 'scopeChange']) {
  test(`${action} invalidates a pending start and cancels its late native ID`, async () => {
    const h = harness(), waiting = deferred(); h.starts.push(() => waiting.promise);
    const start = h.store.start(); await settle();
    if (action === 'close') h.store.closePreview();
    if (action === 'dispose') h.store.dispose();
    if (action === 'rootChange') h.workspace.replaceRoot(root('workspace-b'));
    if (action === 'closing') { h.workspace.closing = true; h.workspace.publish(); h.workspace.closing = false; h.workspace.publish(); }
    if (action === 'sessionRestore') { h.session.restoring = true; h.session.publish(); h.session.restoring = false; h.session.publish(); }
    if (action === 'workspaceRestore') { h.workspace.restoring = true; h.workspace.publish(); h.workspace.restoring = false; h.workspace.publish(); }
    if (action === 'scopeChange') h.search.publish({ scope: { directoryId: 'other', name: 'other', path: '/other' } });
    const request = h.calls[0].request;
    waiting.resolve({ workspaceId: request.search.workspaceId, previewId: 'late-preview', scope: {
      directoryId: request.search.directoryId, name: 'workspace-a', path: root().path },
      query: request.search.query, replacement: request.replacement,
      matchCase: request.search.matchCase, wholeWord: request.search.wholeWord, isRegex: request.search.isRegex });
    await start; await settle(); assert.equal(h.store.getSnapshot().open, false);
    assert.equal(h.calls.filter(call => call.kind === 'page').length, 0);
    assert.deepEqual(h.cancelled, [{ workspaceId: root().id, previewId: 'late-preview' }]);
  });
}

test('Scope change closes an accepted preview while draft options retain it', async () => {
  const h = harness(); await h.store.start(); const before = h.store.getSnapshot().request;
  h.search.setMatchCase(true); h.search.setIncludeHiddenFiles(true); assert.equal(h.store.getSnapshot().request, before);
  h.search.publish({ scope: { directoryId: 'other', name: 'other', path: '/other' } });
  await settle(); assert.equal(h.store.getSnapshot().open, false); assert.equal(h.cancelled.length, 1);
});

test('Replacement section starts collapsed and folding it closes the preview while preserving its input', async () => {
  const h = harness(); assert.equal(h.store.getSnapshot().expanded, false);
  h.store.setExpanded(true); h.store.setReplacement('keep my draft'); await h.store.start();
  h.store.setExpanded(false); await settle(); const state = h.store.getSnapshot();
  assert.equal(state.open, false); assert.equal(state.expanded, false); assert.equal(state.replacement, 'keep my draft');
  assert.equal(h.cancelled.length, 1);
});

test('Temporary hiding for another dialog or workspace action retains preview and scanning', async () => {
  const h = harness(), waiting = deferred(); h.pages.push(() => waiting.promise);
  const start = h.store.start(); await settle(); h.store.setTemporarilyHidden(true);
  assert.equal(h.store.getSnapshot().open, true); assert.equal(h.store.getSnapshot().running, true);
  waiting.resolve(previewUpdate([...h.infos.values()][0])); await start;
  h.store.setTemporarilyHidden(false); assert.equal(h.store.getSnapshot().update.totalMatches, 3); assert.equal(h.cancelled.length, 0);
});

test('Partial runtime errors and skipped files stay visible without claiming completion', async () => {
  const h = harness(), failure = { code: 'workspaceReplaceOutputTooLarge', detail: 'over output limit' };
  const skipped = [{ id: 'skip', fileName: 'large.txt', path: '/large.txt', sizeBytes: 2000000, limitBytes: 1000000,
    error: { code: 'tooLarge', detail: 'large' } }];
  h.pages.push((request, info) => previewUpdate(info, { counts: [600], scanned: 25, skipped, error: failure }));
  await h.store.start(); await settle(); const state = h.store.getSnapshot();
  assert.equal(state.open, true); assert.equal(state.update.totalMatches, 600); assert.equal(state.update.skippedFileCount, 1);
  assert.deepEqual(state.error, failure); assert.equal(state.running, false); assert.equal(h.cancelled.length, 1);
});

test('Native cancellation keeps partial counts and ends automatic reads', async () => {
  const h = harness(); h.pages.push((request, info) => previewUpdate(info, { cancelled: true }));
  await h.store.start(); assert.equal(h.store.getSnapshot().cancelled, true);
  assert.equal(h.calls.filter(call => call.kind === 'page').length, 1);
});

test('No matches finishes with an accurate empty preview', async () => {
  const h = harness(); h.pages.push((request, info) => previewUpdate(info, { counts: [], scanned: 12 }));
  await h.store.start(); assert.equal(h.store.getSnapshot().update.totalMatches, 0);
  assert.equal(h.store.getSnapshot().open, true); assert.equal(h.store.getSnapshot().running, false);
});

test('A malformed or wrong-session page is rejected without accepting false counts', async () => {
  const h = harness(); h.pages.push((request, info) => ({ ...previewUpdate(info), totalMatches: 999 }));
  await h.store.start(); assert.equal(h.store.getSnapshot().update, null);
  assert.equal(h.store.getSnapshot().error.code, 'workspaceReplaceUnavailable');
});
