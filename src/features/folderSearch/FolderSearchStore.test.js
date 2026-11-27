import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, deferred, searchUpdate, settle } from './folderSearchTestSupport.js';
import { DEFAULT_EXCLUDED_DIRECTORIES } from './folderSearchRequest.js';
import { root } from '../workspace/workspaceTestSupport.js';

const snapshot = h => h.store.getSnapshot();
const begin = async h => { h.store.setQuery('generated'); await h.store.start(); return snapshot(h); };
const pair = h => { const group = snapshot(h).update.fileGroups[0]; return [group, group.matches[0]]; };

test('a disk search captures only the native request fields and freezes the request while sidebar drafts change', async t => {
  const h = harness(); t.after(h.store.dispose);
  assert.deepEqual(snapshot(h).extensions, ['js', 'txt', 'swift']);
  h.store.setQuery('generated'); h.store.setGlobPattern(' **/*.txt '); h.store.setFileNameKeywords('readme；notes');
  h.store.setExcludedDirectoryNames(' node_modules； .git\n build;; '); h.store.toggleExtension('txt');
  await h.store.start();
  const request = snapshot(h).request;
  assert.deepEqual(Object.keys(request).sort(), ['workspaceId', 'directoryId', 'query', 'matchCase', 'wholeWord', 'isRegex',
    'mode', 'selectedExtensions', 'globPattern', 'fileNameKeywords', 'includeHiddenFiles', 'excludedDirectoryNames'].sort());
  assert.equal(request.directoryId, h.workspace.capture().rootId);
  assert.equal(request.globPattern, '**/*.txt'); assert.deepEqual(request.excludedDirectoryNames, ['node_modules', '.git', 'build']);
  assert.deepEqual(request.selectedExtensions, ['txt']);
  assert.ok(Object.isFrozen(request) && Object.isFrozen(request.selectedExtensions) && Object.isFrozen(request.excludedDirectoryNames));
  h.store.setQuery('other'); h.store.setMatchCase(true); h.store.selectAllExtensions();
  h.store.setGlobPattern('src/**'); h.store.setExcludedDirectoryNames('');
  assert.equal(snapshot(h).request, request); assert.equal(snapshot(h).update.result.query, 'generated');
  assert.equal(snapshot(h).request.matchCase, false); assert.equal(snapshot(h).resultScope.path, '/generated/scope');
});

test('selecting a subdirectory expands and focuses the sidebar without scanning; entire workspace cancels old scanning', async t => {
  const h = harness(); t.after(h.store.dispose);
  assert.equal(h.store.searchInFolder('folder-id'), true);
  assert.equal(snapshot(h).expanded, true); assert.equal(snapshot(h).focusRequest, 1); assert.equal(h.calls.length, 0);
  assert.equal(snapshot(h).scope.directoryId, 'folder-id');
  await begin(h); assert.equal(h.calls[0].request.directoryId, 'folder-id');
  h.store.entireWorkspace(); await settle();
  assert.equal(snapshot(h).scope, null); assert.equal(snapshot(h).resultsVisible, true);
  assert.equal(snapshot(h).cancelled, true); assert.equal(snapshot(h).canResume, false); assert.equal(h.cancelled.length, 1);
  assert.equal(snapshot(h).focusRequest, 2); assert.equal(snapshot(h).expanded, true);
  assert.equal(h.store.searchInFolder('file-id'), false);
});

test('query whitespace is normalized before sending and validating results; an all-whitespace draft preserves old results', async t => {
  const h = harness(); t.after(h.store.dispose);
  h.store.setQuery(' \t needle \n '); await h.store.start();
  assert.equal(h.calls[0].request.query, 'needle'); assert.equal(snapshot(h).request.query, 'needle');
  assert.equal(snapshot(h).update.result.query, 'needle'); assert.equal(snapshot(h).error, null);
  assert.equal(snapshot(h).query, ' \t needle \n ');
  const old = snapshot(h).update; h.store.setQuery(' \t\n　 '); await h.store.start();
  assert.equal(snapshot(h).error.localizationKey, 'app.please_enter_search_text'); assert.equal(snapshot(h).update, old);
  assert.equal(h.calls.filter(call => call.kind === 'start').length, 1); assert.equal(h.cancelled.length, 0);
});

test('query trim matches main Foundation NEL and zero-width-space handling and preserves BOM characters', async t => {
  const h = harness(); t.after(h.store.dispose);
  for (const [query, expected] of [['\u0085needle\u0085', 'needle'], ['\u200Bneedle\u200B', 'needle'],
    ['\uFEFFneedle\uFEFF', '\uFEFFneedle\uFEFF'], ['\u180Eneedle\u180E', '\u180Eneedle\u180E']]) {
    h.store.setQuery(query); await h.store.start();
    assert.equal(snapshot(h).request.query, expected); assert.equal(snapshot(h).update.result.query, expected);
    assert.equal(snapshot(h).error, null); assert.equal(h.calls.filter(call => call.kind === 'start').at(-1).request.query, expected);
  }
  const old = snapshot(h).update, count = h.calls.length;
  h.store.setQuery('\u0085\u200B \u3000'); await h.store.start();
  assert.equal(snapshot(h).error.localizationKey, 'app.please_enter_search_text'); assert.equal(snapshot(h).update, old);
  assert.equal(h.calls.length, count);
});

test('cancelNavigation invalidates only the pending document open while scanning can finish normally', async t => {
  const h = harness(); t.after(h.store.dispose); await begin(h);
  const pendingOpen = deferred(), pendingPage = deferred(), saved = snapshot(h); let edited = false;
  h.pages.push(pendingPage.promise); const scanning = h.store.resume();
  h.store.openResult = async request => { await pendingOpen.promise; if (!request.isCurrent()) return null; edited = true; return { id: 'document' }; };
  const navigation = h.store.selectResult(...pair(h)); assert.equal(snapshot(h).navigating, true);
  h.store.cancelNavigation();
  assert.equal(snapshot(h).navigating, false); assert.equal(snapshot(h).running, true);
  assert.equal(snapshot(h).resultsVisible, true); assert.equal(snapshot(h).cancelled, false); assert.equal(h.cancelled.length, 0);
  pendingOpen.resolve(); await navigation; assert.equal(edited, false); assert.equal(snapshot(h).selectedId, null);
  pendingPage.resolve(searchUpdate(saved.update, saved.request, { rows: 2, scanned: 3, finished: true })); await scanning;
  assert.equal(snapshot(h).update.finished, true); assert.equal(snapshot(h).update.result.totalMatches, 3);
  assert.equal(snapshot(h).running, false); assert.equal(h.cancelled.length, 0);
});

test('continue reads the same session and keeps the original request rather than edited draft filters', async t => {
  const h = harness(); t.after(h.store.dispose); await begin(h);
  const request = snapshot(h).request, searchId = snapshot(h).update.searchId;
  h.store.setQuery('edited'); h.store.selectMode('multiKeywordParagraph');
  h.pages.push(searchUpdate({ searchId, workspaceId: request.workspaceId }, request, { rows: 501, finished: true, scanned: 4 }));
  const result = await h.store.resume();
  assert.equal(result.finished, true); assert.equal(snapshot(h).canResume, false); assert.equal(snapshot(h).request, request);
  assert.equal(h.calls.filter(call => call.kind === 'start').length, 1);
  assert.deepEqual(h.calls.at(-1).request, { workspaceId: request.workspaceId, searchId });
  assert.equal(result.fileGroups[0].matches.length, 501); assert.equal(result.result.totalMatches, 502);
});

test('cancel preserves accepted rows and navigation, discards late progress and permanently disables continue', async t => {
  const h = harness(); t.after(h.store.dispose); await begin(h);
  const saved = snapshot(h).update; h.store.cancel(); await settle();
  assert.equal(snapshot(h).update, saved); assert.equal(snapshot(h).cancelled, true); assert.equal(snapshot(h).canResume, false);
  h.emit(searchUpdate(saved, snapshot(h).request, { rows: 2, scanned: 2 }));
  assert.equal(snapshot(h).update, saved); await h.store.resume();
  assert.equal(h.calls.filter(call => call.kind === 'page').length, 1);
  await h.store.selectResult(...pair(h)); assert.equal(h.opened.length, 1);
  assert.equal(h.opened[0].isCurrent(), true); assert.equal(snapshot(h).selectedId, pair(h)[1].id);
});

test('close while start is pending cancels the returned native session and cannot reopen the result panel', async t => {
  const h = harness(); t.after(h.store.dispose);
  const pending = deferred(); h.starts.push(pending.promise); h.store.setQuery('generated');
  const task = h.store.start(); assert.equal(snapshot(h).starting, true);
  h.store.closeResults(); pending.resolve({ searchId: 'late', workspaceId: h.workspace.root.id,
    scope: { directoryId: h.workspace.root.rootId, name: 'scope', path: '/generated' } });
  await task; await settle();
  assert.equal(snapshot(h).resultsVisible, false); assert.equal(snapshot(h).starting, false); assert.equal(snapshot(h).update, null);
  assert.deepEqual(h.cancelled, [{ workspaceId: h.workspace.root.id, searchId: 'late' }]);
  assert.equal(h.calls.filter(call => call.kind === 'page').length, 0);
});

test('a rejected ICU expression preserves the old result session and remains navigable without cancelling it', async t => {
  const h = harness(); t.after(h.store.dispose); await begin(h);
  const saved = snapshot(h), error = { code: 'workspaceSearchRegex', detail: 'generated ICU validation detail' };
  h.starts.push(Promise.reject(error)); h.store.setQuery('(?invalid)'); h.store.setRegex(true);
  await h.store.start(); await settle();
  assert.equal(snapshot(h).request, saved.request); assert.equal(snapshot(h).update, saved.update);
  assert.equal(snapshot(h).canResume, true); assert.equal(snapshot(h).resultsVisible, true);
  assert.equal(snapshot(h).error, error); assert.equal(h.cancelled.length, 0);
  await h.store.selectResult(...pair(h)); assert.equal(h.opened[0].request, saved.request);
});

test('advanced ICU syntax reaches native validation and successful replacement ignores events from the old search', async t => {
  const h = harness(); t.after(h.store.dispose); await begin(h);
  const old = snapshot(h).update;
  h.store.setQuery('(?<=prefix)a++'); h.store.setRegex(true); await h.store.start(); await settle();
  assert.equal(h.calls.filter(call => call.kind === 'start').length, 2);
  assert.equal(snapshot(h).request.query, '(?<=prefix)a++'); assert.equal(snapshot(h).request.isRegex, true);
  const saved = snapshot(h).update; h.emit(searchUpdate(old, { ...snapshot(h).request, query: 'generated' }, { rows: 3 }));
  assert.equal(snapshot(h).update, saved); assert.equal(h.cancelled[0].searchId, old.searchId);
});

test('invalid glob and empty or out-of-range multi-keyword drafts preserve earlier results', async t => {
  const h = harness(); t.after(h.store.dispose); await begin(h);
  const saved = snapshot(h).update;
  h.store.setGlobPattern('[z-a]'); await h.store.start();
  assert.equal(snapshot(h).globValid, false); assert.equal(snapshot(h).error.localizationKey, 'app.batch_glob_invalid_pattern');
  h.store.setGlobPattern(''); h.store.selectMode('multiKeywordLine'); h.store.setQuery('one'); await h.store.start();
  assert.deepEqual(snapshot(h).error, { localizationKey: 'app.search_multi_keyword_too_few_placeholder', params: { count: 2 } });
  h.store.setQuery('a b c d e f g h i'); await h.store.start();
  assert.equal(snapshot(h).error.localizationKey, 'app.search_multi_keyword_too_many_placeholder');
  h.store.setQuery(''); await h.store.start(); assert.equal(snapshot(h).error.localizationKey, 'app.please_enter_search_text');
  assert.equal(snapshot(h).update, saved); assert.equal(h.calls.filter(call => call.kind === 'start').length, 1);
});

test('AND options are free and still turn off regex and whole word', async t => {
  const h = harness(); t.after(h.store.dispose); await begin(h);
  h.store.setRegex(true); h.store.setWholeWord(true); h.store.selectMode('multiKeywordParagraph');
  assert.equal(snapshot(h).mode, 'multiKeywordParagraph');
  assert.equal(snapshot(h).isRegex, false); assert.equal(snapshot(h).wholeWord, false);
  h.store.setQuery('one two'); await h.store.start(); assert.equal(snapshot(h).resultsVisible, true);
});



test('a pending start remains invalid after workspace closing intent is withdrawn', async t => {
  const h = harness(); t.after(h.store.dispose);
  const pending = deferred(); h.starts.push(pending.promise); h.store.setQuery('generated'); const task = h.store.start();
  h.workspace.closing = true; h.workspace.publish(); assert.equal(snapshot(h).starting, false);
  h.workspace.closing = false; h.workspace.publish();
  pending.resolve({ searchId: 'late-after-close', workspaceId: h.workspace.root.id,
    scope: { directoryId: h.workspace.root.rootId, name: 'scope', path: '/generated' } }); await task; await settle();
  assert.equal(snapshot(h).resultsVisible, false); assert.equal(h.cancelled.at(-1).searchId, 'late-after-close');
});

test('switching workspace resets scope/type/path/name/mode while preserving main search and exclusion preferences', async t => {
  const h = harness(); t.after(h.store.dispose); await begin(h);
  h.store.searchInFolder('folder-id'); h.store.toggleExtension('txt'); h.store.setGlobPattern('src/**');
  h.store.setFileNameKeywords('readme'); h.store.setMatchCase(true); h.store.setWholeWord(true); h.store.setRegex(true);
  h.store.setIncludeHiddenFiles(true); h.store.setExcludedDirectoryNames('custom'); h.store.selectMode('multiKeywordLine');
  // Retain case/word/regex independently of the mode reset, exactly as the original root reset does.
  h.store.selectMode('standard'); h.store.setWholeWord(true); h.store.setRegex(true);
  h.workspace.replaceRoot(root('workspace-b')); await settle();
  const state = snapshot(h);
  assert.equal(state.root.id, 'workspace-b'); assert.equal(state.scope, null); assert.deepEqual(state.selectedExtensions, []);
  assert.equal(state.globPattern, ''); assert.equal(state.fileNameKeywords, ''); assert.equal(state.mode, 'standard');
  assert.equal(state.query, 'generated'); assert.equal(state.matchCase, true); assert.equal(state.wholeWord, true); assert.equal(state.isRegex, true);
  assert.equal(state.includeHiddenFiles, true); assert.equal(state.excludedDirectoryNames, 'custom');
  assert.equal(state.resultsVisible, false); assert.equal(state.update, null); assert.equal(state.request, null);
  assert.equal(h.cancelled.length, 1);
  assert.equal(DEFAULT_EXCLUDED_DIRECTORIES.length, 14);
});

test('external editing dialogs temporarily hide results without cancelling the scan or changing the frozen query', async t => {
  const h = harness(); t.after(h.store.dispose); await begin(h);
  const saved = snapshot(h), next = searchUpdate(saved.update, saved.request, { rows: 2, scanned: 3 });
  h.store.setResultsFocused(true); h.store.setTemporarilyHidden(true);
  assert.equal(h.store.isResultsFocused(), false); assert.equal(snapshot(h).resultsVisible, true);
  h.emit(next); assert.equal(snapshot(h).update.result.totalMatches, 3); assert.equal(h.cancelled.length, 0);
  assert.equal(await h.store.selectResult(...pair(h)), null);
  h.store.setTemporarilyHidden(false); await h.store.selectResult(...pair(h)); assert.equal(h.opened.length, 1);
  assert.equal(snapshot(h).request, saved.request);
});

test('out-of-order or malformed progress cannot remove rows, reduce counters or overwrite terminal results', async t => {
  const h = harness(); t.after(h.store.dispose); await begin(h);
  const first = snapshot(h).update, request = snapshot(h).request;
  h.emit(searchUpdate(first, request, { rows: 3, scanned: 4, finished: true })); const saved = snapshot(h).update;
  h.emit(first); assert.equal(snapshot(h).update, saved);
  h.emit({ ...saved, result: { ...saved.result, totalMatches: 99 } }); assert.equal(snapshot(h).update, saved);
  h.emit({ ...saved, workspaceId: 'wrong' }); assert.equal(snapshot(h).update, saved);
  h.emit({ ...saved, result: { ...saved.result, query: 'wrong' } }); assert.equal(snapshot(h).update, saved);
  const replaced = structuredClone(saved); replaced.fileGroups[0].matches[0].id = 'unregistered'; h.emit(replaced);
  assert.equal(snapshot(h).update, saved); assert.ok(Object.isFrozen(saved.fileGroups[0].matches[0]));
});

test('a result row from the preceding progress render resolves to its current registered match', async t => {
  const h = harness(); t.after(h.store.dispose); await begin(h);
  const old = pair(h), request = snapshot(h).request;
  h.emit(searchUpdate(snapshot(h).update, request, { rows: 2, scanned: 3 }));
  await h.store.selectResult(...old); assert.equal(h.opened.length, 1);
  assert.equal(h.opened[0].match, pair(h)[1]); assert.equal(h.opened[0].request, request);
});

test('closing results invalidates in-flight document navigation and skips late selection state', async t => {
  const h = harness(); t.after(h.store.dispose); await begin(h);
  const pending = deferred(); let edited = false;
  h.store.openResult = async request => { await pending.promise; if (!request.isCurrent()) return null; edited = true; return { id: 'document' }; };
  const task = h.store.selectResult(...pair(h)); assert.equal(snapshot(h).navigating, true);
  h.store.closeResults(); pending.resolve(); await task;
  assert.equal(edited, false); assert.equal(snapshot(h).selectedId, null); assert.equal(snapshot(h).navigating, false);
});

test('late subscription release and late start reply are released after disposal without reviving state', async () => {
  const h = harness(), registration = deferred(), pending = deferred(); let released = 0;
  h.platform.onWorkspaceSearchProgress = () => registration.promise;
  h.starts.push(pending.promise); h.store.setQuery('generated'); const task = h.store.start(); await settle();
  h.store.dispose(); registration.resolve(() => { released++; });
  pending.resolve({ searchId: 'disposed', workspaceId: h.workspace.root.id,
    scope: { directoryId: h.workspace.root.rootId, name: 'scope', path: '/generated' } });
  await task; await settle(); assert.equal(released, 1); assert.equal(h.cancelled.at(-1).searchId, 'disposed');
  assert.equal(h.store.listeners.size, 0); assert.equal(h.workspace.listeners.size, 0);
});

test('collapse closes the result window and pending page replies cannot restore the scan', async t => {
  const h = harness(); t.after(h.store.dispose); await begin(h);
  const pending = deferred(), saved = snapshot(h); h.pages.push(pending.promise);
  const task = h.store.resume(); assert.equal(snapshot(h).running, true);
  h.store.setExpanded(false); pending.resolve(searchUpdate(saved.update, saved.request, { rows: 2 })); await task;
  assert.equal(snapshot(h).resultsVisible, false); assert.equal(snapshot(h).update, saved.update);
  assert.equal(snapshot(h).running, false); assert.equal(snapshot(h).canResume, false);
});

test('a terminal native runtime error preserves partial results and cannot continue', async t => {
  const h = harness(); t.after(h.store.dispose);
  h.pages.push(request => ({ ...searchUpdate({ ...request }, { query: 'generated', mode: 'standard', matchCase: false }),
    result: { ...searchUpdate({ ...request }, { query: 'generated', mode: 'standard', matchCase: false }).result,
      error: { code: 'workspaceSearchRegex', detail: 'generated runtime limit' } } }));
  await begin(h); assert.equal(snapshot(h).update.result.totalMatches, 2);
  assert.equal(snapshot(h).canResume, false); assert.equal(snapshot(h).error.code, 'workspaceSearchRegex');
  await h.store.resume(); assert.equal(h.calls.filter(call => call.kind === 'page').length, 1);
});

test('a picked directory is independent of the workspace tree and can be replaced or cancelled', async t => {
  const h = harness(); t.after(() => h.store.dispose());
  const original = h.workspace.capture();
  const selected = { id: 'detached', rootId: 'detached-dir', path: '/chosen', name: 'chosen' };
  h.store.platform.pickSearchFolder = async () => selected;
  assert.equal(await h.store.chooseFolder(), true);
  h.store.setQuery('needle'); await h.store.start();
  assert.equal(h.calls[0].request.workspaceId, selected.id);
  assert.equal(h.calls[0].request.directoryId, selected.rootId);
  assert.equal(h.workspace.capture(), original);
  h.store.platform.pickSearchFolder = async () => null;
  assert.equal(await h.store.chooseFolder(), false);
  assert.equal(h.store.getSnapshot().root.id, selected.id);
  h.store.entireWorkspace();
  assert.equal(h.store.getSnapshot().root, original);
});
