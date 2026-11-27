import test from 'node:test';
import assert from 'node:assert/strict';
import { DocumentSession } from './DocumentSession.js';
import { documentText } from './formatOperations.js';
import { captureOpenTabs } from './sessionRecovery.js';
import { attachBufferFormatting } from '../editor/bufferFormatting.js';
import { captureSavedComparison } from '../comparison/comparisonSources.js';

import { normalizedModel } from './undoableModelTestSupport.js';

function restoredDraft(text, savedText = '') {
  const writes = [];
  const platform = {
    saveDocument: async (request) => {
      writes.push(request);
      return { id: request.id, path: '/generated.txt', name: 'generated.txt',
        encoding: request.encoding, bom: false, version: 'saved-draft' };
    },
    listRecentDocuments: async () => ({ documents: [], warning: null }),
  };
  const session = new DocumentSession({
    platform,
    createBuffer: (file) => attachBufferFormatting(normalizedModel(file.text), file),
  });
  const id = session.add({ id: 'generated-draft', name: 'generated.txt', text, savedText, restoreDirty: true });
  return { session, id, entry: session.entries.get(id), model: session.getBuffer(id), writes };
}

test('dirty draft recovery preserves raw mixed endings in comparison, session records, undo, redo and save bytes', async () => {
  const raw = '未保存的生成草稿\n中文🙂\r\n';
  const { session, id, entry, model, writes } = restoredDraft(raw);
  assert.notEqual(model.getValue(), raw);
  assert.equal(documentText(entry), raw);
  assert.equal(model.getDocumentLength(), raw.length);
  assert.equal(entry.savedText, '');
  assert.equal(entry.metadata.dirty, true);
  assert.equal(captureOpenTabs(session).items[0].text, raw);
  assert.equal((await captureSavedComparison(session, id)).modifiedText, raw);
  assert.equal(model.undo(), true);
  assert.equal(documentText(entry), '');
  assert.equal(entry.metadata.dirty, false);
  assert.equal(model.redo(), true);
  assert.equal(documentText(entry), raw);
  assert.equal(entry.metadata.dirty, true);
  assert.equal(await session.save(id), true);
  assert.equal(writes.length, 1);
  assert.deepEqual(Buffer.from(writes[0].text, 'utf8'), Buffer.from(raw, 'utf8'));
  assert.equal(entry.metadata.dirty, false);
  assert.equal(documentText(entry), raw);
  session.dispose();
});

test('recovery retains different LF, CRLF and CR patterns for both nonempty baseline and restored draft', () => {
  const baseline = '基准甲\r基准乙\n基准丙\r\n';
  const raw = '草稿甲\n草稿乙\r\n草稿丙\r';
  const { session, entry, model } = restoredDraft(raw, baseline);
  const savedVersion = entry.savedVersion;
  assert.equal(documentText(entry), raw);
  assert.equal(entry.savedText, baseline);
  assert.equal(captureOpenTabs(session).items[0].text, raw);
  assert.equal(model.undo(), true);
  assert.equal(model.getAlternativeVersionId(), savedVersion);
  assert.equal(documentText(entry), baseline);
  assert.equal(entry.metadata.dirty, false);
  assert.equal(model.redo(), true);
  assert.equal(documentText(entry), raw);
  assert.equal(entry.metadata.dirty, true);
  assert.equal(model.getDocumentLength(), raw.length);
  session.dispose();
});
