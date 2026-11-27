import test from 'node:test';
import assert from 'node:assert/strict';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { AnnotationStore } from './AnnotationStore.js';
import { DocumentSession } from '../documents/DocumentSession.js';
import { annotationModel, editModel, memoryStorage } from './annotationTestSupport.js';

function harness(storage = memoryStorage(), workspace = false) {
  const session = new DocumentSession({ createBuffer: (file) => annotationModel(file.text) });
  session.add({ id: 'first', text: 'one\ntwo\nthree\nfour', path: '/test/first.txt', name: 'first.txt' });
  if (workspace) session.entries.get('first').metadata.workspaceRoot = '/test';
  const holder = { current: null };
  const lease = getStableResource(holder, [session, storage], () => new AnnotationStore({ storage }));
  const store = lease.resource;
  const setup = () => {
    const release = lease.retain(), disconnect = store.connect(session);
    return () => { disconnect(); release(); };
  };
  let cleanup = setup();
  const replay = async () => {
    cleanup();
    assert.equal(getStableResource(holder, [session, storage], () => assert.fail('must keep store')), lease);
    cleanup = setup();
    await Promise.resolve();
  };
  const unmount = async () => { cleanup(); await Promise.resolve(); };
  const dispose = async () => { await unmount(); session.dispose(); };
  return { session, store, model: session.getBuffer('first'), replay, unmount, dispose };
}

test('annotation effect replay preserves collapsed anchors and their original positions through real Monaco undo/redo', async (t) => {
  const h = harness(); t.after(h.dispose);
  h.store.toggleBookmark('first', 3); h.store.setMarker('first', 4, 'green');
  const controller = h.store.documents.get('first').controller;
  editModel(h.model, { startLineNumber: 2, startColumn: 1, endLineNumber: 4, endColumn: 1 }, '');
  assert.equal(h.store.getDocument('first').bookmarks[0].line, 2);
  assert.equal(h.store.getDocument('first').markers[0].line, 2);
  await h.replay();
  assert.equal(h.store.documents.get('first').controller, controller);
  assert.equal(h.model.isDisposed(), false);
  await h.model.undo();
  assert.equal(h.store.getDocument('first').bookmarks[0].line, 3);
  assert.equal(h.store.getDocument('first').markers[0].line, 4);
  await h.model.redo();
  assert.equal(h.store.getDocument('first').bookmarks[0].line, 2);
  await h.replay();
  await h.model.undo();
  assert.equal(h.store.getDocument('first').bookmarks[0].line, 3);
  assert.equal(h.store.getDocument('first').markers[0].line, 4);
});

test('failed persistence still retains in-memory bookmarks, markers and warning across repeated effect replay', async (t) => {
  const storage = { getItem: () => null, setItem: () => { throw new Error('generated storage failure'); } };
  const h = harness(storage, true); t.after(h.dispose);
  h.store.toggleBookmark('first', 2); h.store.setMarker('first', 3, 'green');
  assert.ok(h.store.getSnapshot().warning);
  for (let index = 0; index < 3; index++) await h.replay();
  assert.equal(h.store.getDocument('first').bookmarks[0].line, 2);
  assert.equal(h.store.getDocument('first').markers[0].line, 3);
  assert.ok(h.store.getSnapshot().warning);
  assert.equal(h.session.beforeRemoveListeners.size, 1);
  h.store.setLabels({ bookmark: (line) => `translated ${line}` });
  assert.equal(h.store.getDocument('first').bookmarks[0].line, 2);
});

test('true annotation unmount removes decorations and listeners while leaving the document model alive', async () => {
  const h = harness();
  h.store.toggleBookmark('first', 2);
  let updates = 0; h.store.subscribe(() => updates++);
  await h.unmount();
  assert.equal(h.store.documents.size, 0);
  assert.equal(h.store.listeners.size, 0);
  assert.equal(h.model.getAllDecorations().length, 0);
  assert.equal(h.model.isDisposed(), false);
  assert.equal(h.session.beforeRemoveListeners.size, 0);
  assert.ok(updates > 0);
  await h.dispose();
});
