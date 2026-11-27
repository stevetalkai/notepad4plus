import test from 'node:test';
import assert from 'node:assert/strict';
import { AnnotationStore } from './AnnotationStore.js';
import { DocumentSession } from '../documents/DocumentSession.js';
import { annotationModel, editModel, memoryStorage } from './annotationTestSupport.js';

test('two panes sharing one document reuse decorations and publish a single moved record', () => {
  const model = annotationModel('one\ntwo');
  const store = new AnnotationStore();
  const one = store.ensureDocument('one', model, { path: '/one', name: 'one' });
  store.toggleBookmark('one', 2);
  const two = store.ensureDocument('one', model, { path: '/one', name: 'one' });
  assert.equal(one, two);
  assert.equal(model.getAllDecorations().length, 1);
  let updates = 0; const unsubscribe = store.subscribe(() => updates++);
  editModel(model, { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, 'new\n');
  assert.equal(updates, 1);
  assert.equal(store.getDocument('one').bookmarks[0].line, 3);
  unsubscribe(); store.dispose(); model.dispose();
});

test('saved files reopen in this session; drafts use their document identity and never become fake paths', () => {
  const store = new AnnotationStore();
  const file = annotationModel('file'); const draft = annotationModel('draft');
  store.ensureDocument('file', file, { path: 'C:\\notes\\one.txt', name: 'one.txt' });
  store.ensureDocument('draft', draft, { name: 'Untitled-1' });
  store.toggleBookmark('file', 1); store.toggleBookmark('draft', 1);
  const item = store.getItems({ documentId: 'draft' })[0];
  assert.equal(item.documentId, 'draft'); assert.equal(item.path, null);
  store.forgetDocument('file'); store.forgetDocument('draft');
  const reopened = annotationModel('file'); const newDraft = annotationModel('draft');
  store.ensureDocument('new-file', reopened, { path: 'C:\\notes\\one.txt' });
  store.ensureDocument('new-draft', newDraft, {});
  assert.equal(store.getDocument('new-file').bookmarks.length, 1);
  assert.equal(store.getDocument('new-draft').bookmarks.length, 0);
  store.dispose(); [file, draft, reopened, newDraft].forEach((m) => m.dispose());
});

test('every marker colour is free', () => {
  const store = new AnnotationStore();
  const model = annotationModel('one\ntwo'); store.ensureDocument('one', model);
  store.setMarker('one', 1, 'purple'); store.setMarker('one', 2, 'red');
  assert.deepEqual(store.getDocument('one').markers.map((m) => m.styleId), ['purple', 'red']);
  store.dispose(); model.dispose();
});

test('confirming a captured file clear after tab activation clears the requested document only', () => {
  const store = new AnnotationStore();
  const a = annotationModel('a'), b = annotationModel('b');
  store.ensureDocument('a', a, { path: '/a' }); store.ensureDocument('b', b, { path: '/b' });
  store.toggleBookmark('a', 1); store.toggleBookmark('b', 1);
  const captured = store.captureBookmarkClearTarget({ documentId: 'a' });
  store.getItems({ documentId: 'b' });
  store.clearBookmarks(captured);
  assert.equal(store.getDocument('a').bookmarks.length, 0);
  assert.equal(store.getDocument('b').bookmarks.length, 1);
  store.dispose(); a.dispose(); b.dispose();
});

test('workspace clear preserves markers and standalone records, and scopes do not mix similar roots', () => {
  const store = new AnnotationStore({ storage: memoryStorage() });
  const models = ['a', 'b', 'c'].map((text) => annotationModel(text));
  store.ensureDocument('a', models[0], { path: '/work/a', workspaceRoot: '/work', name: 'a' });
  store.ensureDocument('b', models[1], { path: '/work2/b', workspaceRoot: '/work2', name: 'b' });
  store.ensureDocument('c', models[2], { path: '/outside/c', name: 'c' });
  store.setWorkspace('/work', [{ documentId: 'a', path: '/work/a' }]);
  for (const id of ['a', 'b', 'c']) store.toggleBookmark(id, 1);
  store.setMarker('a', 1, 'green');
  store.clearBookmarks(store.captureBookmarkClearTarget({ documentId: 'a', scope: 'workspace' }));
  assert.equal(store.getDocument('a').bookmarks.length, 0);
  assert.equal(store.getDocument('a').markers.length, 1);
  assert.equal(store.getDocument('b').bookmarks.length, 1);
  assert.equal(store.getDocument('c').bookmarks.length, 1);
  store.dispose(); models.forEach((m) => m.dispose());
});

test('cancelled and failed save-as preserve identity; success migrates marks and close detaches before model disposal', async () => {
  let response = null;
  const session = new DocumentSession({ createBuffer: (file) => annotationModel(file.text),
    platform: { saveDocument: async () => { if (response instanceof Error) throw response; return response; }, listRecent: async () => [] } });
  session.add({ id: 'one', text: 'one\ntwo', path: '/old', name: 'old' });
  const store = new AnnotationStore(); store.connect(session); store.toggleBookmark('one', 2);
  assert.equal(await session.save('one', { saveAs: true }), false);
  response = new Error('failed'); await assert.rejects(session.save('one', { saveAs: true }));
  assert.equal(store.getDocument('one').path, '/old');
  assert.equal(store.persistence.get({ path: '/old' }).bookmarks.length, 1);
  response = { path: '/new', name: 'new', encoding: 'utf-8', version: {} };
  await session.save('one', { saveAs: true });
  assert.equal(store.getDocument('one').path, '/new');
  assert.equal(store.persistence.get({ path: '/old' }).bookmarks.length, 0);
  assert.equal(store.persistence.get({ path: '/new' }).bookmarks[0].line, 2);
  const model = session.getBuffer('one');
  let detached = false; model.onWillDispose(() => { detached = model.getAllDecorations().length === 0 && !store.getDocument('one'); });
  session.remove('one'); assert.equal(detached, true);
  store.dispose(); session.dispose();
});
