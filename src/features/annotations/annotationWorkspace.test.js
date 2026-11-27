import test from 'node:test';
import assert from 'node:assert/strict';
import { editModel } from './annotationTestSupport.js';
import { annotationWorkspaceHarness, deferred, settle } from './annotationWorkspaceTestSupport.js';

test('current workspace lists unopened saved records independently of active draft or outside file', async (t) => {
  const h = annotationWorkspaceHarness({ seed: [
    { path: '/generated/a/z10.txt', recordId: 'z10', bookmarks: [{ line: 4, previewText: 'disk ten' }], markers: [] },
    { path: '/generated/a/z2.txt', recordId: 'z2', bookmarks: [{ line: 2, previewText: 'disk two' }], markers: [] },
  ] }); t.after(() => h.dispose());
  h.add('inside', '/generated/a/inside.txt'); h.add('outside', '/generated/outside.txt'); h.add('draft', null);
  h.connect(); await h.store.flushPersistence();
  h.store.toggleBookmark('draft', 1); h.store.toggleBookmark('outside', 1);
  assert.equal(h.store.getWorkspace(), h.workspace.capture());
  assert.equal(h.store.preferredScope('inside'), 'workspace');
  assert.equal(h.store.preferredScope('draft'), 'workspace');
  assert.equal(h.store.preferredScope('outside'), 'file');
  const options = { documentId: 'outside', scope: 'workspace' };
  assert.deepEqual(h.store.getItems(options).map((item) => item.relativePath), ['z10.txt', 'z2.txt']);
  assert.deepEqual(h.store.getItems({ ...options, order: 'navigation' }).map((item) => item.recordId), ['z2', 'z10']);
  assert.ok(h.store.getItems(options).every((item) => item.documentId === null && item.workspaceId === 'root-a'));
  assert.equal(h.store.getItems({ documentId: 'draft', scope: 'file' }).length, 1);
  assert.equal(h.store.getItems({ documentId: 'outside', scope: 'file' }).length, 1);
  await h.store.flushPersistence();
  assert.equal(h.calls.filter((call) => call.type === 'write').length, 0);
});

test('membership comes from native registered IDs rather than a Windows path prefix', async (t) => {
  const h = annotationWorkspaceHarness({ root: { id: 'windows', path: 'C:\\Work' } }); t.after(() => h.dispose());
  h.add('case', 'c:\\WORK\\one.txt'); h.add('lookalike', 'C:\\Work-copy\\two.txt');
  h.platform.readWorkspaceAnnotations = async () => ({ workspaceId: 'windows', rootPath: 'C:\\Work', revision: 0,
    files: [{ recordId: 'case-record', documentId: 'case', path: 'c:\\WORK\\one.txt', relativePath: 'one.txt',
      name: 'one.txt', bookmarks: [], markers: [] }], warnings: [] });
  h.connect(); await h.store.flushPersistence();
  assert.equal(h.store.preferredScope('case'), 'workspace');
  assert.equal(h.store.preferredScope('lookalike'), 'file');
  assert.deepEqual(h.store.availableScopes(), ['workspace', 'file']);
});

test('late initial read cannot replace a new local mark, and accepted write survives shared-model undo', async (t) => {
  const h = annotationWorkspaceHarness({ seed: [{ path: '/generated/a/one.txt', recordId: 'old',
    bookmarks: [{ line: 1, previewText: 'old disk' }], markers: [] }] }); t.after(() => h.dispose());
  h.add('one', '/generated/a/one.txt');
  const gate = deferred(), read = h.platform.readWorkspaceAnnotations.bind(h.platform);
  h.platform.readWorkspaceAnnotations = async (...args) => { const result = await read(...args); await gate.promise; return result; };
  h.connect(); await settle();
  h.store.toggleBookmark('one', 3);
  const controller = h.store.documents.get('one').controller;
  const model = h.session.getBuffer('one');
  editModel(model, { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, 'new\n');
  gate.resolve(); await h.store.flushPersistence();
  assert.deepEqual(h.records.get('/generated/a/one.txt').bookmarks.map((item) => item.line), [1, 4]);
  assert.equal(h.store.ensureDocument('one', model, h.session.entries.get('one').metadata).controller, controller);
  await model.undo(); await h.store.flushPersistence();
  assert.deepEqual(h.store.getDocument('one').bookmarks.map((item) => item.line), [1, 3]);
  assert.deepEqual(h.records.get('/generated/a/one.txt').bookmarks.map((item) => item.line), [1, 3]);
});

test('deleting a restored mark during a pending refresh does not resurrect it', async (t) => {
  const h = annotationWorkspaceHarness({ seed: [{ path: '/generated/a/one.txt', recordId: 'old',
    bookmarks: [{ line: 2, previewText: 'two' }], markers: [] }] }); t.after(() => h.dispose());
  h.add('one', '/generated/a/one.txt'); h.connect(); await h.store.flushPersistence();
  assert.equal(h.store.getDocument('one').bookmarks[0].line, 2);
  const gate = deferred(), read = h.platform.readWorkspaceAnnotations.bind(h.platform);
  h.platform.readWorkspaceAnnotations = async (...args) => { const result = await read(...args); await gate.promise; return result; };
  const refresh = h.store.workspaceService.read(); await settle();
  h.store.toggleBookmark('one', 2); gate.resolve(); await refresh; await h.store.flushPersistence();
  assert.deepEqual(h.store.getDocument('one').bookmarks, []);
  assert.deepEqual(h.records.get('/generated/a/one.txt').bookmarks, []);
});

test('serialized native writes merge edits during a pending write and retain the latest colour and line', async (t) => {
  const h = annotationWorkspaceHarness(); t.after(() => h.dispose());
  h.add('one', '/generated/a/one.txt'); h.connect(); await h.store.flushPersistence();
  const gate = deferred(), write = h.platform.writeDocumentAnnotations.bind(h.platform); let first = true;
  h.platform.writeDocumentAnnotations = async (request) => { if (first) { first = false; await gate.promise; } return write(request); };
  h.store.toggleBookmark('one', 1); await settle();
  h.store.toggleBookmark('one', 3); h.store.setMarker('one', 2, 'green');
  gate.resolve(); await h.store.flushPersistence();
  assert.deepEqual(h.records.get('/generated/a/one.txt').bookmarks.map((item) => item.line), [1, 3]);
  assert.equal(h.records.get('/generated/a/one.txt').markers[0].styleId, 'green');
  assert.equal(h.calls.filter((call) => call.type === 'write').length, 2);
});

test('workspace A to B to A rejects old reads and clear confirmations without deleting the original root', async (t) => {
  const h = annotationWorkspaceHarness(); t.after(() => h.dispose());
  h.add('one', '/generated/a/one.txt'); h.connect(); await h.store.flushPersistence();
  h.store.toggleBookmark('one', 2); await h.store.flushPersistence();
  const captured = h.store.captureBookmarkClearTarget({ documentId: 'one', scope: 'workspace' });
  const gate = deferred(), read = h.platform.readWorkspaceAnnotations.bind(h.platform); let delayed = true;
  h.platform.readWorkspaceAnnotations = async (...args) => {
    const result = await read(...args); if (delayed) { delayed = false; await gate.promise; } return result;
  };
  const stale = h.store.workspaceService.read(); await settle();
  h.workspace.set({ id: 'root-b', path: '/generated/b' });
  h.workspace.set({ id: 'root-a', path: '/generated/a' });
  assert.throws(() => h.store.clearBookmarks(captured), (error) => error.code === 'workspaceChanged');
  gate.resolve(); await stale; await h.store.flushPersistence();
  assert.equal(h.store.getDocument('one').bookmarks[0].line, 2);
  assert.equal(h.records.get('/generated/a/one.txt').bookmarks[0].line, 2);
  h.workspace.set(null);
  assert.equal(h.store.getItems({ documentId: 'one', scope: 'workspace' }).length, 0);
  assert.equal(h.store.getItems({ documentId: 'one', scope: 'file' }).length, 1);
  assert.equal(h.store.persistence.get({ path: '/generated/a/one.txt', workspaceRoot: '/generated/a' }).bookmarks[0].line, 2);
  assert.equal(h.calls.filter((call) => call.type === 'move').length, 0);
});

test('only accepted save-as changes migrate native records, including a destination outside the current root', async (t) => {
  const h = annotationWorkspaceHarness(); t.after(() => h.dispose());
  h.add('one', '/generated/a/old.txt'); h.connect(); await h.store.flushPersistence();
  h.store.toggleBookmark('one', 2); h.store.setMarker('one', 3, 'green'); await h.store.flushPersistence();
  let result = null;
  h.platform.saveDocument = async () => { if (result instanceof Error) throw result; return result; };
  assert.equal(await h.session.save('one', { saveAs: true }), false);
  result = new Error('generated save failure'); await assert.rejects(h.session.save('one', { saveAs: true }));
  assert.equal(h.calls.filter((call) => call.type === 'move').length, 0);
  result = { path: '/generated/a/new.txt', name: 'new.txt', encoding: 'utf-8', version: 'new-version' };
  await h.session.save('one', { saveAs: true }); await h.store.flushPersistence();
  assert.equal(h.records.has('/generated/a/old.txt'), false);
  assert.equal(h.records.get('/generated/a/new.txt').bookmarks[0].line, 2);
  result = { ...result, path: '/generated/outside/new.txt', version: 'outside-version' };
  await h.session.save('one', { saveAs: true }); await h.store.flushPersistence();
  assert.equal(h.records.has('/generated/a/new.txt'), false);
  assert.equal(h.records.has('/generated/outside/new.txt'), false);
  assert.equal(h.store.preferredScope('one'), 'file');
  assert.equal(h.store.getDocument('one').markers[0].line, 3);
  assert.equal(h.calls.filter((call) => call.type === 'move').length, 2);
});

test('native disk warnings retain both local kinds and explicit retry reads before saving again', async (t) => {
  const h = annotationWorkspaceHarness(); t.after(() => h.dispose());
  h.add('one', '/generated/a/one.txt'); h.connect(); await h.store.flushPersistence();
  h.platform.writeWarning = [{ kind: 'bookmarks', code: 'workspaceAnnotationsWrite', detail: 'generated bookmark disk failure' },
    { kind: 'markers', code: 'workspaceAnnotationsRead', detail: 'generated malformed marker JSON' }];
  h.store.toggleBookmark('one', 2); h.store.setMarker('one', 3, 'green'); await h.store.flushPersistence();
  assert.equal(h.store.getSnapshot().warnings.length, 2);
  assert.equal(h.store.getSnapshot().workspaceReady, true);
  assert.equal(h.store.getSnapshot().warning.detail, 'generated bookmark disk failure');
  assert.equal(h.store.getDocument('one').markers[0].line, 3);
  const before = h.calls.length; h.platform.writeWarning = [];
  await h.store.retryPersistence();
  assert.equal(h.calls[before].type, 'read');
  assert.equal(h.store.getSnapshot().warning, null);
  assert.equal(h.records.get('/generated/a/one.txt').bookmarks[0].line, 2);
});

test('CAS rejection keeps local marks and retry refreshes the native revision without an automatic loop', async (t) => {
  const h = annotationWorkspaceHarness(); t.after(() => h.dispose());
  h.add('one', '/generated/a/one.txt'); h.connect(); await h.store.flushPersistence();
  const original = h.platform.writeDocumentAnnotations.bind(h.platform); let attempts = 0;
  h.platform.writeDocumentAnnotations = async () => { attempts++; throw { code: 'workspaceAnnotationsChanged' }; };
  h.store.toggleBookmark('one', 2); await h.store.flushPersistence();
  assert.equal(attempts, 2);
  assert.equal(h.store.getSnapshot().warning.code, 'workspaceAnnotationsChanged');
  assert.equal(h.store.getDocument('one').bookmarks[0].line, 2);
  h.platform.writeDocumentAnnotations = original; await h.store.retryPersistence();
  assert.equal(h.records.get('/generated/a/one.txt').bookmarks[0].line, 2);
  assert.equal(h.store.getSnapshot().warning, null);
});

test('workspace clear includes unopened records, preserves markers and saves a mark added while clearing', async (t) => {
  const h = annotationWorkspaceHarness({ seed: [{ recordId: 'disk', path: '/generated/a/unopened.txt',
    bookmarks: [{ line: 7, previewText: 'unopened' }], markers: [{ line: 8, styleId: 'red', previewText: 'keep' }] }] }); t.after(() => h.dispose());
  h.add('one', '/generated/a/one.txt'); h.add('draft', null); h.connect(); await h.store.flushPersistence();
  h.store.toggleBookmark('one', 1); h.store.setMarker('one', 2, 'green'); h.store.toggleBookmark('draft', 1); await h.store.flushPersistence();
  const gate = deferred(), clear = h.platform.clearWorkspaceBookmarks.bind(h.platform);
  h.platform.clearWorkspaceBookmarks = async (request) => { await gate.promise; return clear(request); };
  const target = h.store.captureBookmarkClearTarget({ documentId: 'draft', scope: 'workspace' });
  assert.equal(target.workspaceId, 'root-a'); assert.equal(target.count, 2);
  const pending = h.store.clearBookmarks(target); await settle();
  h.store.toggleBookmark('one', 3); gate.resolve(); await pending; await h.store.flushPersistence();
  assert.deepEqual(h.records.get('/generated/a/unopened.txt').bookmarks, []);
  assert.equal(h.records.get('/generated/a/unopened.txt').markers[0].styleId, 'red');
  assert.deepEqual(h.records.get('/generated/a/one.txt').bookmarks.map((item) => item.line), [3]);
  assert.equal(h.store.getDocument('draft').bookmarks.length, 1);
});

test('connection replay retains model anchors and native state; flush completes membership writes before release', async (t) => {
  const h = annotationWorkspaceHarness(); t.after(() => h.dispose());
  h.add('one', '/generated/a/one.txt'); h.connect(); await h.store.flushPersistence();
  h.store.toggleBookmark('one', 3); await h.store.flushPersistence();
  const model = h.session.getBuffer('one'), controller = h.store.documents.get('one').controller;
  const reads = h.calls.filter((call) => call.type === 'read').length;
  h.connect(); h.connect(); await h.store.flushPersistence();
  assert.equal(h.calls.filter((call) => call.type === 'read').length, reads);
  assert.equal(h.store.documents.get('one').controller, controller);
  editModel(model, { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, 'new\n');
  await h.store.flushPersistence();
  h.session.remove('one'); await h.store.flushPersistence();
  assert.equal(h.store.getItems({ scope: 'workspace' })[0].line, 4);
  assert.equal(h.store.getItems({ scope: 'workspace' })[0].documentId, null);
});

test('saving or re-reading a native version refreshes membership without scanning on every keystroke', async (t) => {
  const h = annotationWorkspaceHarness(); t.after(() => h.dispose());
  h.add('one', '/generated/a/one.txt'); h.connect(); await h.store.flushPersistence();
  const before = h.calls.filter((call) => call.type === 'read').length;
  editModel(h.session.getBuffer('one'), { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, 'edited');
  await h.store.flushPersistence();
  assert.equal(h.calls.filter((call) => call.type === 'read').length, before);
  h.session.entries.get('one').metadata.version = 'saved-or-redecoded-version'; h.session.publish();
  await h.store.flushPersistence();
  assert.equal(h.calls.filter((call) => call.type === 'read').length, before + 1);
  assert.equal(h.store.workspaceService.bindings.get('one').version, 'saved-or-redecoded-version');
});

test('a single version rejection refreshes and saves automatically, with no user action or infinite retry', async (t) => {
  const h = annotationWorkspaceHarness(); t.after(() => h.dispose());
  h.add('one', '/generated/a/one.txt'); h.connect(); await h.store.flushPersistence();
  const write = h.platform.writeDocumentAnnotations.bind(h.platform), before = h.calls.length; let attempts = 0;
  h.platform.writeDocumentAnnotations = async (request) => { if (++attempts === 1) throw { code: 'externalChange' }; return write(request); };
  h.store.toggleBookmark('one', 2); await h.store.flushPersistence();
  assert.equal(attempts, 2);
  assert.equal(h.calls[before].type, 'read');
  assert.equal(h.records.get('/generated/a/one.txt').bookmarks[0].line, 2);
  assert.equal(h.store.getSnapshot().warning, null);
});

test('first-save draft marks and save-as during the first pending root read use confirmed native bindings', async (t) => {
  const h = annotationWorkspaceHarness(); t.after(() => h.dispose());
  h.add('one', '/generated/a/old.txt'); h.add('draft', null);
  const gate = deferred(), read = h.platform.readWorkspaceAnnotations.bind(h.platform);
  h.platform.readWorkspaceAnnotations = async (...args) => { const result = await read(...args); await gate.promise; return result; };
  h.connect(); await settle();
  h.store.toggleBookmark('one', 2); h.store.toggleBookmark('draft', 3);
  h.platform.saveDocument = async ({ id }) => ({ path: `/generated/a/${id}-saved.txt`, name: `${id}-saved.txt`,
    encoding: 'utf-8', version: `saved-${id}` });
  await h.session.save('one', { saveAs: true }); await h.session.save('draft', { saveAs: true });
  gate.resolve(); await h.store.flushPersistence();
  assert.equal(h.records.has('/generated/a/old.txt'), false);
  assert.equal(h.records.get('/generated/a/one-saved.txt').bookmarks[0].line, 2);
  assert.equal(h.records.get('/generated/a/draft-saved.txt').bookmarks[0].line, 3);
  assert.equal(h.calls.filter((call) => call.type === 'move').length, 1);
  assert.equal(h.store.preferredScope('draft'), 'workspace');
});

test('retry saves an accepted move outside the root after a disk failure without reusing its revoked source binding', async (t) => {
  const h = annotationWorkspaceHarness(); t.after(() => h.dispose());
  h.add('one', '/generated/a/old.txt'); h.connect(); await h.store.flushPersistence();
  h.store.toggleBookmark('one', 2); await h.store.flushPersistence();
  h.platform.writeWarning = [{ kind: 'bookmarks', code: 'workspaceAnnotationsWrite', detail: 'generated disk failure' }];
  h.platform.readWarning = h.platform.writeWarning;
  h.platform.saveDocument = async () => ({ path: '/generated/outside.txt', name: 'outside.txt', encoding: 'utf-8', version: 'outside' });
  await h.session.save('one', { saveAs: true }); await h.store.flushPersistence();
  const moves = h.calls.filter((call) => call.type === 'move').length;
  assert.equal(h.store.getSnapshot().warning.code, 'workspaceAnnotationsWrite');
  h.platform.retryWorkspaceAnnotations = async (request) => {
    h.calls.push({ type: 'retry', ...request }); h.platform.readWarning = []; h.platform.writeWarning = [];
    return h.platform.snapshot();
  };
  await h.store.retryPersistence();
  assert.equal(h.calls.filter((call) => call.type === 'move').length, moves);
  assert.equal(h.calls.filter((call) => call.type === 'retry').length, 1);
  assert.equal(h.store.getSnapshot().warning, null);
  assert.equal(h.store.getDocument('one').bookmarks[0].line, 2);
  assert.equal(h.records.has('/generated/a/old.txt'), false);
  assert.equal(h.store.workspaceService.pendingDocuments.size, 0);
});

test('failed initial reads preserve local marks and recover on explicit retry', async (t) => {
  const h = annotationWorkspaceHarness(); t.after(() => h.dispose());
  h.add('one', '/generated/a/one.txt');
  const read = h.platform.readWorkspaceAnnotations.bind(h.platform);
  h.platform.readWorkspaceAnnotations = async () => { throw { code: 'workspaceAnnotationsRead', detail: 'generated failure' }; };
  h.connect(); h.store.toggleBookmark('one', 2); await h.store.flushPersistence();
  assert.equal(h.store.getSnapshot().warning.code, 'workspaceAnnotationsRead');
  assert.equal(h.store.getSnapshot().workspaceReady, false);
  assert.equal(h.store.getDocument('one').bookmarks[0].line, 2);
  h.platform.readWorkspaceAnnotations = read; await h.store.retryPersistence();
  assert.equal(h.store.getSnapshot().workspaceReady, true);
  assert.equal(h.records.get('/generated/a/one.txt').bookmarks[0].line, 2);
  assert.equal(h.store.getSnapshot().warning, null);
});

test('typing before the initial annotation read completes does not turn unloaded disk marks into a clear request', async (t) => {
  const h = annotationWorkspaceHarness({ seed: [{ path: '/generated/a/one.txt', recordId: 'disk',
    bookmarks: [{ line: 2, previewText: 'two' }], markers: [{ line: 3, styleId: 'green', previewText: 'three' }] }] });
  t.after(() => h.dispose()); h.add('one', '/generated/a/one.txt');
  const gate = deferred(), read = h.platform.readWorkspaceAnnotations.bind(h.platform);
  h.platform.readWorkspaceAnnotations = async (...args) => { const result = await read(...args); await gate.promise; return result; };
  h.connect(); await settle();
  const model = h.session.getBuffer('one');
  editModel(model, { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, 'new\n');
  gate.resolve(); await h.store.flushPersistence();
  assert.equal(h.store.getDocument('one').bookmarks[0].line, 2);
  assert.equal(h.store.getDocument('one').markers[0].line, 3);
  assert.equal(h.records.get('/generated/a/one.txt').bookmarks.length, 1);
  assert.equal(h.records.get('/generated/a/one.txt').markers.length, 1);
  editModel(model, { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, 'later\n');
  await h.store.flushPersistence();
  assert.equal(h.store.getDocument('one').bookmarks[0].line, 3);
});

for (const operation of ['bookmark', 'marker', 'clear-bookmarks']) test(`initial read preserves the untouched annotation kind during ${operation}`, async (t) => {
  const h = annotationWorkspaceHarness({ seed: [{ path: '/generated/a/one.txt', recordId: 'disk',
    bookmarks: [{ line: 1, previewText: 'one' }], markers: [{ line: 2, styleId: 'red', previewText: 'two' }] }] });
  t.after(() => h.dispose()); h.add('one', '/generated/a/one.txt');
  const gate = deferred(), read = h.platform.readWorkspaceAnnotations.bind(h.platform);
  h.platform.readWorkspaceAnnotations = async (...args) => { const result = await read(...args); await gate.promise; return result; };
  h.connect(); await settle();
  if (operation === 'marker') h.store.setMarker('one', 3, 'green');
  else {
    h.store.toggleBookmark('one', 3);
    if (operation === 'clear-bookmarks') h.store.clearBookmarks(h.store.captureBookmarkClearTarget({ documentId: 'one' }));
  }
  const controller = h.store.documents.get('one').controller;
  gate.resolve(); await h.store.flushPersistence();
  const { bookmarks, markers } = h.records.get('/generated/a/one.txt');
  assert.deepEqual(bookmarks.map((item) => item.line), operation === 'clear-bookmarks' ? [] : operation === 'bookmark' ? [1, 3] : [1]);
  assert.deepEqual(markers.map((item) => [item.line, item.styleId]), operation === 'marker' ? [[2, 'red'], [3, 'green']] : [[2, 'red']]);
  assert.equal(h.store.documents.get('one').controller, controller, 'loading another kind must retain local anchors and undo tracking');
});

test('initial merge respects same-line removal and recolouring without deleting unrelated native rows', async (t) => {
  const h = annotationWorkspaceHarness({ seed: [{ path: '/generated/a/one.txt', recordId: 'disk',
    bookmarks: [{ line: 1 }, { line: 2 }], markers: [{ line: 1, styleId: 'red' }, { line: 2, styleId: 'red' }, { line: 3, styleId: 'red' }] }] });
  t.after(() => h.dispose()); h.add('one', '/generated/a/one.txt');
  const gate = deferred(), read = h.platform.readWorkspaceAnnotations.bind(h.platform);
  h.platform.readWorkspaceAnnotations = async (...args) => { const result = await read(...args); await gate.promise; return result; };
  h.connect(); await settle();
  h.store.toggleBookmark('one', 1); h.store.toggleBookmark('one', 1);
  h.store.setMarker('one', 1, 'green'); h.store.removeMarker('one', 2);
  gate.resolve(); await h.store.flushPersistence();
  assert.deepEqual(h.records.get('/generated/a/one.txt').bookmarks.map((item) => item.line), [2]);
  assert.deepEqual(h.records.get('/generated/a/one.txt').markers.map((item) => [item.line, item.styleId]), [[1, 'green'], [3, 'red']]);
});

test('explicit initial clear suppresses old bookmarks but preserves later additions and their text undo positions', async (t) => {
  const h = annotationWorkspaceHarness({ seed: [{ path: '/generated/a/one.txt', recordId: 'disk',
    bookmarks: [{ line: 1 }], markers: [{ line: 2, styleId: 'red' }] }] });
  t.after(() => h.dispose()); h.add('one', '/generated/a/one.txt');
  const gate = deferred(), read = h.platform.readWorkspaceAnnotations.bind(h.platform);
  h.platform.readWorkspaceAnnotations = async (...args) => { const result = await read(...args); await gate.promise; return result; };
  h.connect(); await settle();
  h.store.toggleBookmark('one', 3); h.store.clearBookmarks(h.store.captureBookmarkClearTarget({ documentId: 'one' }));
  h.store.toggleBookmark('one', 4);
  const model = h.session.getBuffer('one');
  editModel(model, { startLineNumber: 2, startColumn: 1, endLineNumber: 4, endColumn: 1 }, '');
  gate.resolve(); await h.store.flushPersistence();
  assert.deepEqual(h.store.getDocument('one').bookmarks.map((item) => item.line), [2]);
  assert.equal(h.store.getDocument('one').markers[0].styleId, 'red');
  await model.undo(); await h.store.flushPersistence();
  assert.deepEqual(h.store.getDocument('one').bookmarks.map((item) => item.line), [4]);
  assert.equal(h.store.getDocument('one').markers[0].styleId, 'red');
});

test('save-as during the initial read merges existing source records before the confirmed path migration', async (t) => {
  const h = annotationWorkspaceHarness({ seed: [{ path: '/generated/a/old.txt', recordId: 'source',
    bookmarks: [{ line: 1 }], markers: [{ line: 2, styleId: 'red' }] }] });
  t.after(() => h.dispose()); h.add('one', '/generated/a/old.txt');
  const gate = deferred(), read = h.platform.readWorkspaceAnnotations.bind(h.platform);
  h.platform.readWorkspaceAnnotations = async (...args) => { const result = await read(...args); await gate.promise; return result; };
  h.connect(); await settle(); h.store.toggleBookmark('one', 3);
  h.platform.saveDocument = async () => ({ path: '/generated/a/new.txt', name: 'new.txt', encoding: 'utf-8', version: 'saved-new' });
  await h.session.save('one', { saveAs: true }); gate.resolve(); await h.store.flushPersistence();
  assert.deepEqual(h.records.get('/generated/a/new.txt').bookmarks.map((item) => item.line), [1, 3]);
  assert.deepEqual(h.records.get('/generated/a/new.txt').markers.map((item) => [item.line, item.styleId]), [[2, 'red']]);
  assert.equal(h.records.has('/generated/a/old.txt'), false);
});

test('overlapping workspace roots restore their own records without copying the previous root into the new root', async (t) => {
  const h = annotationWorkspaceHarness({ root: { id: 'root-a', path: '/root' } });
  t.after(() => h.dispose()); h.add('one', '/root/sub/a.txt');
  const saved = new Map([['/root', [{ line: 1, previewText: 'one' }]], ['/root/sub', [{ line: 2, previewText: 'two' }]]]);
  let revision = 0;
  const snapshot = () => ({ workspaceId: h.workspace.root.id, rootPath: h.workspace.root.path, revision,
    files: [{ documentId: 'one', recordId: `${h.workspace.root.id}-record`, path: '/root/sub/a.txt', name: 'a.txt',
      relativePath: h.workspace.root.path === '/root' ? 'sub/a.txt' : 'a.txt', version: 'version-one',
      bookmarks: structuredClone(saved.get(h.workspace.root.path)), markers: [] }], warnings: [] });
  h.platform.readWorkspaceAnnotations = async () => snapshot();
  h.platform.writeDocumentAnnotations = async (request) => { saved.set(h.workspace.root.path, structuredClone(request.bookmarks)); revision++; return snapshot(); };
  h.connect(); await h.store.flushPersistence();
  assert.deepEqual(h.store.getDocument('one').bookmarks.map((item) => item.line), [1]);
  h.workspace.set({ id: 'root-b', path: '/root/sub' }); await h.store.flushPersistence();
  assert.deepEqual({ model: h.store.getDocument('one').bookmarks.map((item) => item.line),
    a: saved.get('/root').map((item) => item.line), b: saved.get('/root/sub').map((item) => item.line) },
  { model: [2], a: [1], b: [2] });
  h.workspace.set({ id: 'root-a-reopened', path: '/root' }); await h.store.flushPersistence();
  assert.deepEqual({ model: h.store.getDocument('one').bookmarks.map((item) => item.line),
    a: saved.get('/root').map((item) => item.line), b: saved.get('/root/sub').map((item) => item.line) },
  { model: [1], a: [1], b: [2] });
});

test('switching roots applies only post-switch actions and keeps their live anchors through text undo', async (t) => {
  const h = annotationWorkspaceHarness({ root: { id: 'a', path: '/root' } }); t.after(() => h.dispose());
  h.add('one', '/root/sub/one.txt'); h.add('outside', '/elsewhere.txt'); h.add('draft', null);
  const saved = new Map([['/root', { bookmarks: [{ line: 1, previewText: 'one' }], markers: [{ line: 1, styleId: 'red', previewText: 'one' }] }],
    ['/root/sub', { bookmarks: [{ line: 2, previewText: 'two' }], markers: [{ line: 1, styleId: 'red', previewText: 'one' }] }]]);
  let revision = 0;
  const snapshot = () => ({ workspaceId: h.workspace.root.id, rootPath: h.workspace.root.path, revision,
    files: [{ documentId: 'one', recordId: `${h.workspace.root.id}-record`, path: '/root/sub/one.txt', name: 'one.txt',
      relativePath: 'one.txt', version: 'version-one', ...structuredClone(saved.get(h.workspace.root.path)) }], warnings: [] });
  const gate = deferred();
  h.platform.readWorkspaceAnnotations = async () => { const result = snapshot(); if (h.workspace.root.id === 'b') await gate.promise; return result; };
  h.platform.writeDocumentAnnotations = async (request) => { saved.set(h.workspace.root.path, { bookmarks: request.bookmarks, markers: request.markers }); revision++; return snapshot(); };
  h.connect(); await h.store.flushPersistence();
  h.store.toggleBookmark('outside', 3); h.store.setMarker('draft', 4, 'green');
  const model = h.session.getBuffer('one');
  h.workspace.set({ id: 'b', path: '/root/sub' }); await settle();
  h.store.toggleBookmark('one', 3); h.store.setMarker('one', 1, 'green');
  editModel(model, { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, 'new\n');
  gate.resolve(); await h.store.flushPersistence();
  assert.deepEqual(h.store.getDocument('one').bookmarks.map((item) => item.line), [2, 4]);
  assert.deepEqual(h.store.getDocument('one').markers.map((item) => [item.line, item.styleId]), [[2, 'green']]);
  assert.deepEqual(saved.get('/root').bookmarks.map((item) => item.line), [1]);
  assert.equal(h.store.getDocument('outside').bookmarks[0].line, 3);
  assert.equal(h.store.getDocument('draft').markers[0].line, 4);
  await model.undo(); await h.store.flushPersistence();
  assert.ok(h.store.getDocument('one').bookmarks.some((item) => item.line === 3));
  assert.deepEqual(h.store.getDocument('one').markers.map((item) => [item.line, item.styleId]), [[1, 'green']]);
  assert.equal(h.store.getDocument('one').model, model);
});

for (const operation of ['close', 'close-tabs', 'quit']) test(`unaccepted initial edits prevent real session ${operation} until retry accepts both old and new rows`, async (t) => {
  const h = annotationWorkspaceHarness({ seed: [{ path: '/generated/a/one.txt', recordId: 'disk', bookmarks: [{ line: 1 }], markers: [] }] });
  t.after(() => h.dispose()); h.add('one', '/generated/a/one.txt');
  const read = h.platform.readWorkspaceAnnotations.bind(h.platform), released = [];
  h.platform.releaseDocument = async (id) => { released.push(id); };
  h.platform.readWorkspaceAnnotations = async () => { throw { code: 'workspaceAnnotationsRead' }; };
  h.connect(); h.store.toggleBookmark('one', 3); await h.store.flushPersistence();
  const model = h.session.getBuffer('one'), flush = () => h.store.flushPersistence({ beforeRelease: true });
  const run = () => operation === 'close' ? h.session.close('one', async () => 'discard', flush)
    : operation === 'close-tabs' ? h.session.closeTabs({ scope: 'all' }, async () => 'discard', flush)
      : h.session.prepareQuit(async () => 'discard', flush);
  await assert.rejects(run(), (error) => error.code === 'workspaceAnnotationsRead');
  assert.equal(h.session.getBuffer('one'), model); assert.equal(model.isDisposed(), false);
  assert.deepEqual(released, []);
  h.platform.readWorkspaceAnnotations = read; await h.store.retryPersistence();
  assert.deepEqual(h.records.get('/generated/a/one.txt').bookmarks.map((item) => item.line), [1, 3]);
  assert.equal(await run(), true);
  assert.equal(model.isDisposed(), operation !== 'quit');
});

test('a failed write after successful reading also blocks document release until the pending rows are accepted', async (t) => {
  const h = annotationWorkspaceHarness(); t.after(() => h.dispose()); h.add('one', '/generated/a/one.txt');
  h.platform.releaseDocument = async () => {};
  h.connect(); await h.store.flushPersistence();
  const write = h.platform.writeDocumentAnnotations.bind(h.platform);
  h.platform.writeDocumentAnnotations = async () => { throw { code: 'externalChange' }; };
  h.store.toggleBookmark('one', 3); await h.store.flushPersistence();
  const flush = () => h.store.flushPersistence({ beforeRelease: true });
  await assert.rejects(h.session.close('one', async () => 'discard', flush), (error) => error.code === 'externalChange');
  assert.equal(h.session.getBuffer('one').isDisposed(), false);
  h.platform.writeDocumentAnnotations = write; await h.store.retryPersistence();
  assert.equal(await h.session.close('one', async () => 'discard', flush), true);
  assert.equal(h.records.get('/generated/a/one.txt').bookmarks[0].line, 3);
});

test('accepted disk warnings permit close but prevent quit until native persistence retry succeeds', async (t) => {
  const h = annotationWorkspaceHarness(); t.after(() => h.dispose()); h.add('one', '/generated/a/one.txt');
  h.platform.releaseDocument = async () => {};
  h.connect(); await h.store.flushPersistence();
  const warning = { kind: 'bookmarks', code: 'workspaceAnnotationsWrite', detail: 'generated disk failure' };
  h.platform.writeWarning = [warning]; h.platform.readWarning = [warning];
  h.store.toggleBookmark('one', 3);
  const ordinary = await h.store.flushPersistence(); assert.equal(ordinary[0].code, warning.code);
  assert.equal((await h.store.flushPersistence({ beforeRelease: true }))[0].code, warning.code);
  const quit = () => h.session.prepareQuit(async () => 'discard', () => h.store.flushPersistence({ beforeRelease: true, beforeQuit: true }));
  await assert.rejects(quit(), (error) => error.code === warning.code);
  assert.equal(await h.session.close('one', async () => 'discard', () => h.store.flushPersistence({ beforeRelease: true })), true);
  h.platform.retryWorkspaceAnnotations = async () => { h.platform.writeWarning = []; h.platform.readWarning = []; return h.platform.snapshot(); };
  await h.store.retryPersistence();
  assert.equal(await quit(), true);
  assert.equal(h.records.get('/generated/a/one.txt').bookmarks[0].line, 3);
});

test('an initial read failure without local annotation mutations permits close and quit', async (t) => {
  const h = annotationWorkspaceHarness(); t.after(() => h.dispose()); h.add('one', '/generated/a/one.txt');
  h.platform.releaseDocument = async () => {};
  h.platform.readWorkspaceAnnotations = async () => { throw { code: 'workspaceAnnotationsRead' }; };
  h.connect(); await h.store.flushPersistence();
  assert.equal(await h.session.prepareQuit(async () => 'discard', () => h.store.flushPersistence({ beforeRelease: true, beforeQuit: true })), true);
  assert.equal(await h.session.close('one', async () => 'discard', () => h.store.flushPersistence({ beforeRelease: true })), true);
});

for (const code of ['workspaceAnnotationsRead', 'workspaceAnnotationsWrite']) for (const pendingSave of [true, false]) test(`native ${code} with pendingSave=${pendingSave} ${pendingSave ? 'prevents' : 'permits'} quit independently of frontend mutations`, async (t) => {
  const h = annotationWorkspaceHarness(); t.after(() => h.dispose()); h.add('one', '/generated/a/one.txt');
  h.platform.readWarning = [{ kind: 'markers', code, detail: 'generated blocked marker file', pendingSave }];
  h.connect();
  const warnings = await h.store.flushPersistence();
  assert.equal(warnings[0].pendingSave, pendingSave);
  const quit = () => h.session.prepareQuit(async () => 'discard', () => h.store.flushPersistence({ beforeRelease: true, beforeQuit: true }));
  if (pendingSave) {
    await assert.rejects(quit(), (error) => error.code === code && error.pendingSave === true);
    assert.equal(h.session.getBuffer('one').isDisposed(), false);
  } else assert.equal(await quit(), true);
});

test('closing the workspace cannot forget an accepted global disk failure and a later clean native snapshot clears it', async (t) => {
  const h = annotationWorkspaceHarness(); t.after(() => h.dispose()); h.add('one', '/generated/a/one.txt');
  h.connect(); await h.store.flushPersistence();
  const warning = { kind: 'bookmarks', code: 'workspaceAnnotationsWrite', detail: 'generated global disk failure', pendingSave: true };
  h.platform.writeWarning = [warning]; h.platform.readWarning = [warning];
  h.store.toggleBookmark('one', 3); await h.store.flushPersistence();
  h.workspace.set(null);
  assert.equal(h.store.getSnapshot().warning, null, 'current root UI warning can disappear without clearing the native global failure');
  const quit = () => h.session.prepareQuit(async () => 'discard', () => h.store.flushPersistence({ beforeRelease: true, beforeQuit: true }));
  await assert.rejects(quit(), (error) => error.code === 'workspaceAnnotationsWrite');
  h.workspace.set({ id: 'root-b', path: '/generated/b' }); await h.store.flushPersistence();
  await assert.rejects(quit(), (error) => error.code === 'workspaceAnnotationsWrite');
  h.platform.readWarning = []; h.platform.writeWarning = [];
  await h.store.retryPersistence();
  assert.equal(await quit(), true);
  assert.equal(h.records.get('/generated/a/one.txt').bookmarks[0].line, 3);
});
