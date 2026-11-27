import test from 'node:test';
import assert from 'node:assert/strict';
import { DocumentSession } from '../documents/DocumentSession.js';
import { annotationModel, editModel } from '../annotations/annotationTestSupport.js';
import { SplitEditors } from '../split/SplitEditors.js';
import { StructuredPreviewController } from './StructuredPreviewController.js';
import { structuredPreviewKind } from './previewTarget.js';

function fixture(t, restoring = false) {
  const session = new DocumentSession({ restoring, createBuffer: file => annotationModel(file.text, file.id), platform: {} });
  const controller = new StructuredPreviewController(session), split = new SplitEditors(session);
  t.after(() => { controller.dispose(); split.dispose(); session.dispose(); });
  const add = (id, name, text) => session.add({ id, name, text, path: null });
  return { session, controller, split, add };
}

test('shared JSON/YAML preview follows the real primary and retains a close across tab changes without replacing models or undo', async t => {
  const { session, controller, split, add } = fixture(t);
  add('yaml', 'settings.yaml', 'value: 1\n'); add('json', 'settings.jsonc', '{"value":1}'); session.activate('yaml');
  const yaml = session.getBuffer('yaml'), json = session.getBuffer('json');
  split.connect(); split.open('json');
  const view = buffer => ({ buffer, getModel() { return this.buffer; }, setModel(value) { this.buffer = value; } });
  split.onReady('primary', view(yaml)); split.onReady('secondary', view(json));
  assert.equal(split.onFocus('secondary'), true); assert.equal(split.resolveTarget().documentId, 'json');
  controller.connect(); assert.equal(controller.getSnapshot().documentId, 'yaml');
  assert.equal(structuredPreviewKind(session.entries.get('yaml')), 'yaml');
  controller.close(); session.activate('json'); assert.equal(controller.getSnapshot().enabled, false);
  session.activate('yaml'); assert.equal(controller.getSnapshot().enabled, false);
  editModel(yaml, { startLineNumber: 1, startColumn: 8, endLineNumber: 1, endColumn: 9 }, '2');
  const version = yaml.getAlternativeVersionId(); controller.toggle(); controller.close();
  assert.equal(session.getBuffer('yaml'), yaml); assert.equal(session.getBuffer('json'), json);
  assert.equal(yaml.getValue(), 'value: 2\n'); assert.equal(yaml.getAlternativeVersionId(), version);
  assert.equal(session.entries.get('yaml').metadata.dirty, true); assert.equal(split.secondaryId, 'json');
  await yaml.undo(); assert.equal(yaml.getValue(), 'value: 1\n');
  assert.equal(controller.toggle('json'), true); assert.equal(session.activeId, 'json');
  assert.equal(controller.getSnapshot().enabled, true); assert.equal(controller.getSnapshot().documentId, 'json');
});

test('YAML restoration, exact size limits, Save As and unsupported primary keep the shared preview preference accurate', t => {
  const { session, controller, split, add } = fixture(t, true);
  add('yaml', 'settings.yml', 'value: 1\n'); const entry = session.entries.get('yaml'), model = entry.buffer;
  controller.connect(); assert.equal(controller.getSnapshot().available, false);
  session.restoring = false; session.publish(); assert.equal(controller.getSnapshot().enabled, true);
  model.getValueLength = () => 2 * 1024 * 1024; model.getLineCount = () => 50000; session.publish();
  assert.equal(controller.getSnapshot().available, true);
  model.getValueLength = () => 2 * 1024 * 1024 + 1; session.publish();
  assert.equal(controller.getSnapshot().available, false); assert.equal(controller.getSnapshot().enabled, false);
  model.getValueLength = () => 9; model.getLineCount = () => 50001; session.publish();
  assert.equal(controller.getSnapshot().available, false);
  model.getLineCount = () => 2; session.publish(); assert.equal(controller.getSnapshot().available, true);
  assert.equal(controller.getSnapshot().enabled, false);
  entry.metadata.path = '/saved/settings.yml'; session.publish(); assert.equal(controller.getSnapshot().enabled, true);
  split.connect(); split.open('yaml'); add('plain', 'notes.txt', 'ordinary text');
  assert.equal(controller.getSnapshot().available, false); assert.equal(controller.toggle(), false);
  assert.equal(split.secondaryId, 'yaml'); assert.equal(session.activeId, 'plain');
  session.getBuffer('plain').requestedLanguage = 'yaml'; session.publish(); assert.equal(controller.getSnapshot().available, true);
});
