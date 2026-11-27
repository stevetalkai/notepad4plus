import test from 'node:test';
import assert from 'node:assert/strict';
import { DocumentSession } from '../documents/DocumentSession.js';
import { annotationModel, editModel } from '../annotations/annotationTestSupport.js';
import { SplitEditors } from '../split/SplitEditors.js';
import { JSONPreviewController } from './JSONPreviewController.js';

function fixture(t, restoring = false) {
  const session = new DocumentSession({ restoring, createBuffer: file => annotationModel(file.text, file.id), platform: {} });
  const controller = new JSONPreviewController(session), split = new SplitEditors(session);
  t.after(() => { controller.dispose(); split.dispose(); session.dispose(); });
  const add = (id, name = `${id}.json`) => session.add({ id, name, text: '{"value":1}', path: null });
  return { session, controller, split, add };
}

test('preview preference is global: JSON tab switches retain a user close; context preview activates and opens the requested tab', t => {
  const { session, controller, add } = fixture(t);
  add('first'); add('second', 'second.jsonc'); controller.connect();
  assert.equal(controller.getSnapshot().enabled, true);
  controller.close(); session.activate('first');
  assert.equal(controller.getSnapshot().enabled, false);
  assert.equal(controller.toggle('second'), true);
  assert.equal(session.activeId, 'second');
  assert.equal(controller.getSnapshot().enabled, true);
  session.activate('first'); assert.equal(controller.getSnapshot().enabled, true);
  controller.toggle(); assert.equal(controller.getSnapshot().enabled, false);
  add('third', 'third.json5'); assert.equal(controller.getSnapshot().enabled, true);
  add('plain', 'plain.txt'); assert.equal(controller.getSnapshot().enabled, false);
  session.activate('first'); assert.equal(controller.getSnapshot().enabled, false);
});

test('preview changes preserve the real primary and secondary models, text, dirty state, and the existing undo operation', async t => {
  const { session, controller, split, add } = fixture(t);
  add('first'); const original = session.getBuffer('first');
  add('second'); const secondary = session.getBuffer('second'); session.activate('first');
  split.connect(); split.open('second');
  controller.connect();
  editModel(original, { startLineNumber: 1, startColumn: 10, endLineNumber: 1, endColumn: 11 }, '2');
  const text = original.getValue(), version = original.getAlternativeVersionId();
  controller.close(); controller.toggle(); controller.close();
  assert.equal(session.getBuffer('first'), original); assert.equal(session.getBuffer('second'), secondary);
  assert.equal(split.secondaryId, 'second'); assert.equal(original.getValue(), text);
  assert.equal(original.getAlternativeVersionId(), version); assert.equal(session.entries.get('first').metadata.dirty, true);
  await original.undo(); assert.equal(original.getValue(), '{"value":1}');
});

test('restored JSON can open automatically; a large or missing primary never borrows a secondary JSON target', t => {
  const { session, controller, split, add } = fixture(t, true);
  add('json'); controller.connect(); assert.equal(controller.getSnapshot().available, false);
  session.restoring = false; session.publish(); assert.equal(controller.getSnapshot().enabled, true);
  const model = session.getBuffer('json'); model.performanceLarge = true; session.publish();
  assert.equal(controller.getSnapshot().available, false); assert.equal(controller.getSnapshot().enabled, false);
  model.performanceLarge = false; session.publish(); assert.equal(controller.getSnapshot().enabled, false);
  split.connect(); split.open('json'); add('plain', 'plain.txt');
  assert.equal(controller.getSnapshot().available, false); assert.equal(controller.toggle(), false);
  assert.equal(session.activeId, 'plain'); assert.equal(split.secondaryId, 'json');
});

test('closing and disposing the preview release only its session listener', t => {
  const { session, controller, add } = fixture(t); add('json');
  const before = session.listeners.size; controller.connect();
  assert.equal(session.listeners.size, before + 1);
  controller.close(); const snapshot = controller.getSnapshot(); controller.dispose();
  assert.equal(session.listeners.size, before); assert.equal(controller.toggle(), false);
  session.publish(); assert.equal(controller.getSnapshot(), snapshot);
});
