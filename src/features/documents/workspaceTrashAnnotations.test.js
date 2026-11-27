import test from 'node:test';
import assert from 'node:assert/strict';
import { trashHarness } from '../workspace/workspaceTrashTestSupport.js';
import { AnnotationStore } from '../annotations/AnnotationStore.js';
import { annotationModel } from '../annotations/annotationTestSupport.js';

test('system trash closes the model without deleting its saved bookmark or line-marker records', async t => {
  const h = await trashHarness(t), old = h.session.entries.get('doc-0');
  const model = annotationModel('one\ntwo\nthree\n');
  old.changeListener.dispose(); old.buffer.dispose(); old.buffer = model;
  old.savedVersion = model.getAlternativeVersionId();
  old.changeListener = model.onDidChangeContent(() => {
    old.metadata.revision += 1; old.metadata.dirty = model.getAlternativeVersionId() !== old.savedVersion; h.session.publish();
  });
  h.session.createBuffer = file => annotationModel(file.text);
  const store = new AnnotationStore(); store.connect(h.session); t.after(() => store.dispose());
  store.toggleBookmark('doc-0', 2); store.setMarker('doc-0', 3, 'green');
  const identity = { ...store.documents.get('doc-0').identity };
  const records = structuredClone(store.persistence.get(identity));
  await h.controller.trash('folder', { flushBeforeRelease: () => store.flushPersistence({ beforeRelease: true }) });
  assert.equal(store.getDocument('doc-0'), null);
  assert.deepEqual(store.persistence.get(identity), records);
  assert.deepEqual(records.bookmarks.map(item => item.line), [2]);
  assert.deepEqual(records.markers.map(item => [item.line, item.styleId]), [[3, 'green']]);
});
