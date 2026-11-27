import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocumentAnnotations } from './documentAnnotations.js';
import { annotationModel, editModel } from './annotationTestSupport.js';

const range = (start, end = start, endColumn = 1) => ({ startLineNumber: start, startColumn: 1, endLineNumber: end, endColumn });

test('real Monaco insertion moves both records with glyphs and keeps annotation actions outside text undo', async () => {
  const model = annotationModel('first\nmarked\nlast');
  const controller = createDocumentAnnotations({ documentId: 'one', model });
  const before = model.getAlternativeVersionId();
  controller.toggleBookmark(2); controller.setMarker(2, 'purple');
  assert.equal(model.getAlternativeVersionId(), before);
  assert.equal(model.canUndo(), false);
  const decorations = model.getAllDecorations();
  assert.equal(decorations.length, 2);
  assert.equal(decorations.find((d) => d.options.description === 'document-bookmark').options.glyphMarginClassName, null);
  editModel(model, range(1), 'inserted\n');
  assert.deepEqual(controller.getSnapshot().bookmarks, [{ line: 3, previewText: 'marked' }]);
  assert.deepEqual(controller.getSnapshot().markers, [{ line: 3, styleId: 'purple', previewText: 'marked' }]);
  assert.deepEqual(model.getAllDecorations().map((d) => d.range.startLineNumber), [3, 3]);
  await model.undo();
  assert.equal(controller.getSnapshot().bookmarks[0].line, 2);
  await model.redo();
  assert.equal(controller.getSnapshot().markers[0].line, 3);
  controller.dispose(); model.dispose();
});

test('deleting marked lines collapses them and undo restores original locations, including a pre-listener refresh', async () => {
  const model = annotationModel('one\ntwo\nthree\nfour\nfive');
  let controller;
  const earlier = model.onDidChangeContent(() => controller?.synchronize());
  controller = createDocumentAnnotations({ documentId: 'one', model });
  controller.toggleBookmark(3); controller.setMarker(4, 'red');
  editModel(model, range(2, 5), '');
  assert.equal(controller.getSnapshot().bookmarks[0].line, 2);
  assert.equal(controller.getSnapshot().markers[0].line, 2);
  await model.undo();
  assert.equal(controller.getSnapshot().bookmarks[0].line, 3);
  assert.equal(controller.getSnapshot().markers[0].line, 4);
  await model.redo();
  assert.equal(controller.getSnapshot().bookmarks[0].line, 2);
  assert.equal(controller.getSnapshot().markers[0].line, 2);
  earlier.dispose(); controller.dispose(); model.dispose();
});

test('merged bookmark anchors remain separately trackable through undo; removing a mark cannot resurrect it', async () => {
  const model = annotationModel('one\ntwo\nthree\nfour');
  const controller = createDocumentAnnotations({ documentId: 'one', model });
  controller.toggleBookmark(2); controller.toggleBookmark(3);
  editModel(model, range(2, 4), '');
  assert.equal(controller.getSnapshot().bookmarks.length, 1);
  await model.undo();
  assert.deepEqual(controller.getSnapshot().bookmarks.map((mark) => mark.line), [2, 3]);
  controller.toggleBookmark(2);
  await model.redo(); await model.undo();
  assert.deepEqual(controller.getSnapshot().bookmarks.map((mark) => mark.line), [3]);
  controller.dispose(); model.dispose();
});

test('model replacement text refreshes previews and clamps retained marks, without leaking decoration IDs', () => {
  const model = annotationModel('one\r\ntwo\r\nthree');
  const controller = createDocumentAnnotations({ documentId: 'one', model,
    initial: { bookmarks: [3], markers: [{ line: 3, styleID: 'blue' }] } });
  model.setValue('  single🙂  ');
  assert.deepEqual(controller.getSnapshot().bookmarks, [{ line: 1, previewText: 'single🙂' }]);
  assert.equal(controller.getSnapshot().markers[0].line, 1);
  assert.equal(model.getAllDecorations().length, 2);
  controller.dispose();
  assert.equal(model.getAllDecorations().length, 0);
  model.dispose();
});

test('removing a marker reveals a coincident bookmark and leaves its text position unchanged', () => {
  const model = annotationModel('one\ntwo');
  const controller = createDocumentAnnotations({ documentId: 'one', model });
  controller.toggleBookmark(2); controller.setMarker(2, 'green'); controller.removeMarker(2);
  assert.equal(controller.getSnapshot().bookmarks[0].line, 2);
  assert.equal(model.getAllDecorations()[0].options.glyphMarginClassName, 'annotation-bookmark');
  controller.dispose(); model.dispose();
});

test('recolouring a moved marker keeps its original location through text undo and retains the new colour', async () => {
  const model = annotationModel('one\ntwo\nthree\nfour');
  const controller = createDocumentAnnotations({ documentId: 'one', model });
  controller.setMarker(3, 'red');
  editModel(model, range(2, 4), '');
  controller.setMarker(2, 'blue');
  await model.undo();
  assert.deepEqual(controller.getSnapshot().markers, [{ line: 3, styleId: 'blue', previewText: 'three' }]);
  await model.redo();
  assert.equal(controller.getSnapshot().markers[0].styleId, 'blue');
  assert.equal(controller.getSnapshot().markers[0].line, 2);
  controller.dispose(); model.dispose();
});
