import test from 'node:test';
import assert from 'node:assert/strict';
import { AnnotationStore } from './AnnotationStore.js';
import { captureAnnotationTarget, runAnnotationCommand } from './annotationCommands.js';
import { installAnnotations } from './installAnnotations.js';
import { annotationModel } from './annotationTestSupport.js';

test('a captured gutter action targets its old document after focus/model changes, but rejects a replaced model', () => {
  const store = new AnnotationStore(), a = annotationModel('a'), b = annotationModel('b');
  store.ensureDocument('a', a); store.ensureDocument('b', b);
  let current = a;
  const editor = { getModel: () => current, getPosition: () => ({ lineNumber: 1 }) };
  const target = captureAnnotationTarget(store, 'a', editor);
  current = b;
  runAnnotationCommand({ id: 'toggle-bookmark', store, target });
  assert.equal(store.getDocument('a').bookmarks.length, 1);
  assert.equal(store.getDocument('b').bookmarks.length, 0);
  const replacement = annotationModel('replacement'); store.ensureDocument('a', replacement);
  assert.equal(a.getAllDecorations().length, 0);
  assert.equal(replacement.getAllDecorations().length, 1);
  assert.throws(() => runAnnotationCommand({ id: 'set-line-marker', store, target, styleId: 'green' }), (error) => error.code === 'documentChanged');
  store.dispose(); [a, b, replacement].forEach((model) => model.dispose());
});

test('bookmark navigation wraps using the captured editor cursor and never navigates a different model', () => {
  const store = new AnnotationStore(), model = annotationModel('a\nb\nc\nd');
  store.ensureDocument('a', model); store.toggleBookmark('a', 1); store.toggleBookmark('a', 3);
  let current = model, position = { lineNumber: 3, column: 2 }, focuses = 0;
  const editor = { getModel: () => current, getPosition: () => position, setPosition: (next) => { position = next; },
    revealLineInCenter: () => {}, focus: () => { focuses++; } };
  runAnnotationCommand({ id: 'next-bookmark', store, target: captureAnnotationTarget(store, 'a', editor) });
  assert.deepEqual(position, { lineNumber: 1, column: 1 });
  const target = captureAnnotationTarget(store, 'a', editor);
  runAnnotationCommand({ id: 'previous-bookmark', store, target });
  assert.deepEqual(position, { lineNumber: 3, column: 1 });
  current = null;
  assert.throws(() => runAnnotationCommand({ id: 'next-bookmark', store, target }), (error) => error.code === 'documentChanged');
  assert.equal(focuses, 2); store.dispose(); model.dispose();
});

test('both-pane gutter registration captures the clicked line and suppresses only handled gutter menus', () => {
  const store = new AnnotationStore(), model = annotationModel('a\nb'); store.ensureDocument('secondary', model);
  let handler, options = { glyphMargin: false }, captured, disposed = false, prevented = 0;
  const editor = { getModel: () => model, getPosition: () => ({ lineNumber: 1 }), getRawOptions: () => options,
    updateOptions: (next) => { options = { ...options, ...next }; },
    onContextMenu: (callback) => { handler = callback; return { dispose: () => { disposed = true; } }; } };
  const remove = installAnnotations(editor, store, () => 'secondary', { onOpenMenu: (target) => { captured = target; } });
  handler({ target: { type: 6, position: { lineNumber: 2 } } }); assert.equal(captured, undefined);
  handler({ target: { type: 3, position: { lineNumber: 2 } }, event: {
    preventDefault: () => prevented++, stopPropagation() {}, browserEvent: { clientX: 30, clientY: 50 },
  } });
  assert.equal(captured.documentId, 'secondary'); assert.equal(captured.line, 2);
  assert.equal(captured.clientY, 50); assert.equal(prevented, 1); assert.equal(options.glyphMargin, true);
  remove(); assert.equal(disposed, true); assert.equal(options.glyphMargin, false);
  store.dispose(); model.dispose();
});
