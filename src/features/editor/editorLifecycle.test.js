import test from 'node:test';
import assert from 'node:assert/strict';
import { bindEditorDocument, rememberEditorView, registerEditorInstance } from './editorLifecycle.js';
import { getStableResource } from './reactResourceLifetime.js';
import { SplitEditors } from '../split/SplitEditors.js';
import { DocumentSession } from '../documents/DocumentSession.js';
import { annotationModel, editModel } from '../annotations/annotationTestSupport.js';

function editor(views = new Map()) {
  let model = null, view = { position: { lineNumber: 1, column: 1 }, scrollTop: 0 };
  return {
    views, disposed: false, assignments: 0, focuses: 0,
    getModel: () => model,
    getPosition: () => view.position,
    setPosition: (position) => { view = { ...view, position }; },
    setScrollTop: (scrollTop) => { view = { ...view, scrollTop }; },
    setModel(next) { model = next; this.assignments++; view = { position: { lineNumber: 1, column: 1 }, scrollTop: 0 }; },
    saveViewState: () => structuredClone(view),
    restoreViewState: (state) => { view = structuredClone(state); },
    focus() { this.focuses++; },
    detachDocument(current) {
      if (model === current) { rememberEditorView(this, current, views); model = null; }
    },
    dispose() { this.disposed = true; },
  };
}

function session() {
  const value = new DocumentSession({ createBuffer: (file) => annotationModel(file.text) });
  value.add({ id: 'first', name: 'first.txt', text: 'one\ntwo\nthree' });
  value.add({ id: 'second', name: 'second.txt', text: 'alpha\nbeta' });
  value.activate('first');
  return value;
}

test('late old-editor cleanup never clears the newly registered primary or secondary instance', (t) => {
  const documents = session(); t.after(() => documents.dispose());
  const split = new SplitEditors(documents); t.after(split.dispose);
  split.connect();
  for (const role of ['primary', 'secondary']) {
    const old = editor(), current = editor();
    const unsubscribeOld = registerEditorInstance(old, (value, previous) => split.onReady(role, value, previous));
    const unsubscribeCurrent = registerEditorInstance(current, (value, previous) => split.onReady(role, value, previous));
    unsubscribeOld(); unsubscribeOld();
    assert.equal(split.reference(role).current, current);
    unsubscribeCurrent();
    assert.equal(split.reference(role).current, null);
  }
});

test('callback replacement attaches an existing editor to a new owner and cleans only the captured old owner', (t) => {
  const documents = session(); t.after(() => documents.dispose());
  const old = new SplitEditors(documents), next = new SplitEditors(documents), instance = editor();
  t.after(old.dispose); t.after(next.dispose);
  const cleanup = registerEditorInstance(instance, (value, previous) => old.onReady('primary', value, previous));
  registerEditorInstance(instance, (value, previous) => next.onReady('primary', value, previous));
  cleanup();
  assert.equal(old.primaryEditor.current, null);
  assert.equal(next.primaryEditor.current, instance);
});

test('reference changes publish a fresh snapshot; redundant registration and unmatched cleanup do not', (t) => {
  const documents = session(); t.after(() => documents.dispose());
  const split = new SplitEditors(documents); t.after(split.dispose);
  const instance = editor();
  const before = split.getSnapshot();
  let updates = 0; split.subscribe(() => updates++);
  assert.equal(split.onReady('primary', instance), true);
  assert.notEqual(split.getSnapshot(), before);
  assert.equal(split.onReady('primary', instance), false);
  assert.equal(split.onReady('primary', null, editor()), false);
  assert.equal(updates, 1);
  assert.equal(split.onReady('primary', null, instance), true);
  assert.equal(updates, 2);
});

test('editor replacement restores each pane view independently while preserving the same real model and undo', async (t) => {
  const documents = session(); t.after(() => documents.dispose());
  const model = documents.getBuffer('first'), other = documents.getBuffer('second');
  const primaryViews = new Map(), secondaryViews = new Map();
  const primary = editor(primaryViews), secondary = editor(secondaryViews);
  bindEditorDocument(primary, model, primaryViews);
  bindEditorDocument(secondary, model, secondaryViews);
  primary.setPosition({ lineNumber: 3, column: 2 }); primary.setScrollTop(96);
  secondary.setPosition({ lineNumber: 2, column: 1 }); secondary.setScrollTop(32);
  editModel(model, { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, 'unsaved\n');
  const version = model.getAlternativeVersionId();
  primary.detachDocument(model); secondary.detachDocument(model);
  primary.dispose(); secondary.dispose();
  const nextPrimary = editor(primaryViews), nextSecondary = editor(secondaryViews);
  bindEditorDocument(nextPrimary, model, primaryViews);
  bindEditorDocument(nextSecondary, model, secondaryViews);
  assert.deepEqual(nextPrimary.saveViewState(), { position: { lineNumber: 3, column: 2 }, scrollTop: 96 });
  assert.deepEqual(nextSecondary.saveViewState(), { position: { lineNumber: 2, column: 1 }, scrollTop: 32 });
  assert.equal(model.getAlternativeVersionId(), version);
  assert.equal(model.isDisposed(), false);
  await model.undo();
  assert.equal(nextPrimary.getModel().getValue(), 'one\ntwo\nthree');
  assert.equal(nextSecondary.getModel(), model);
  await model.redo();
  assert.equal(nextSecondary.getModel().getValue(), 'unsaved\none\ntwo\nthree');
  bindEditorDocument(nextPrimary, other, primaryViews);
  bindEditorDocument(nextPrimary, model, primaryViews);
  assert.deepEqual(nextPrimary.saveViewState(), { position: { lineNumber: 3, column: 2 }, scrollTop: 96 });
  assert.deepEqual(nextSecondary.saveViewState(), { position: { lineNumber: 2, column: 1 }, scrollTop: 32 });
});

test('unchanged model binding does not reset view, focus, text version or ready registration during disk content updates', (t) => {
  const documents = session(); t.after(() => documents.dispose());
  const model = documents.getBuffer('first'), instance = editor(), views = new Map();
  bindEditorDocument(instance, model, views);
  instance.setPosition({ lineNumber: 2, column: 2 }); instance.setScrollTop(40);
  let ready = 0; registerEditorInstance(instance, () => ready++);
  model.setValue('new disk\ntext');
  const version = model.getAlternativeVersionId();
  assert.equal(bindEditorDocument(instance, model, views, true), false);
  assert.equal(instance.assignments, 1);
  assert.equal(instance.focuses, 0);
  assert.deepEqual(instance.saveViewState(), { position: { lineNumber: 2, column: 2 }, scrollTop: 40 });
  assert.equal(model.getAlternativeVersionId(), version);
  assert.equal(ready, 1);
});

test('split effect replay preserves secondary identity, focused role, live references and editable target', async (t) => {
  const documents = session(); t.after(() => documents.dispose());
  const holder = { current: null };
  const lease = getStableResource(holder, [documents], () => new SplitEditors(documents));
  const split = lease.resource, primary = editor(), secondary = editor();
  let release = lease.retain(); split.connect();
  bindEditorDocument(primary, documents.getBuffer('first'), primary.views);
  split.onReady('primary', primary);
  split.open('second');
  bindEditorDocument(secondary, documents.getBuffer('second'), secondary.views);
  split.onReady('secondary', secondary); split.flushFocus();
  split.disconnect(); release();
  const replay = getStableResource(holder, [documents], () => assert.fail('must keep controller'));
  release = replay.retain(); replay.resource.connect();
  await Promise.resolve();
  assert.equal(replay.resource, split);
  assert.equal(split.getSnapshot().secondaryId, 'second');
  assert.equal(split.getSnapshot().focusedRole, 'secondary');
  assert.equal(split.resolveTarget().editor, secondary);
  assert.equal(split.resolveTarget().model, documents.getBuffer('second'));
  assert.equal(documents.beforeRemoveListeners.size, 1);
  split.disconnect(); release();
  await Promise.resolve();
  assert.equal(split.disposed, true);
  assert.equal(split.primaryEditor.current, null);
  assert.equal(split.secondaryEditor.current, null);
  assert.equal(documents.getBuffer('second').isDisposed(), false);
});
