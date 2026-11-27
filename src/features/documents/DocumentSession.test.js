import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_TABS } from './DocumentSession.js';

import { setup } from './documentTestSupport.js';

test('saving captures one version, and subsequent editing stays dirty', async () => {
  let resolveSave;
  let request;
  const { session, id, buffer } = setup({ saveDocument: (input) => {
    request = input;
    return new Promise((resolve) => { resolveSave = resolve; });
  } });
  buffer.setValue('保存的中文');
  const saving = session.save(id);
  buffer.setValue('保存中继续输入');
  resolveSave({ id, path: '/file.txt', name: 'file.txt', encoding: 'utf-8' });
  assert.equal(await saving, true);
  assert.equal(request.text, '保存的中文');
  assert.equal(buffer.getValue(), '保存中继续输入');
  assert.equal(session.getSnapshot().documents[0].dirty, true);
  assert.equal(session.getSnapshot().documents[0].saving, false);
});

test('failed save keeps content and dirty marker and can be retried', async () => {
  const { session, id, buffer, platform } = setup({ saveDocument: async () => { throw new Error('disk full'); } });
  buffer.setValue('我的未保存内容');
  await assert.rejects(session.save(id), /disk full/);
  assert.equal(buffer.getValue(), '我的未保存内容');
  assert.equal(session.getSnapshot().documents[0].dirty, true);
  platform.saveDocument = async () => ({ path: '/file.txt', name: 'file.txt', encoding: 'utf-8' });
  assert.equal(await session.save(id), true);
  assert.equal(session.getSnapshot().documents[0].dirty, false);
});

test('cancelled Save As leaves name, path and changes intact', async () => {
  const { session, id, buffer } = setup({ saveDocument: async () => null });
  buffer.setValue('中文');
  assert.equal(await session.save(id, { saveAs: true }), false);
  assert.equal(session.getSnapshot().documents[0].path, null);
  assert.equal(session.getSnapshot().documents[0].name, 'Untitled-1');
  assert.equal(session.getSnapshot().documents[0].dirty, true);
});

test('undo back to the saved model version clears the dirty marker', async () => {
  const { session, id, buffer } = setup();
  buffer.setValue('saved');
  await session.save(id);
  const savedVersion = buffer.getAlternativeVersionId();
  buffer.setValue('changed');
  buffer.undoTo('saved', savedVersion);
  assert.equal(session.getSnapshot().documents[0].dirty, false);
  assert.equal(session.getSnapshot().documents[0].revision, 3);
});

test('cancelled close and failed save do not release the document', async () => {
  const { session, id, buffer, released } = setup({ saveDocument: async () => { throw new Error('read only'); } });
  buffer.setValue('changed');
  assert.equal(await session.close(id, async () => 'cancel'), false);
  await assert.rejects(session.close(id, async () => 'save'), /read only/);
  assert.deepEqual(released, []);
  assert.equal(session.getBuffer(id), buffer);
});

test('quit cancellation keeps all tabs and never releases their records', async () => {
  const { session, id, buffer, released } = setup();
  buffer.setValue('first');
  const second = session.newDocument();
  session.getBuffer(second).setValue('second');
  assert.equal(await session.prepareQuit(async (documents) => {
    assert.equal(documents.length, 2);
    return 'cancel';
  }), false);
  assert.equal(session.getSnapshot().documents.length, 2);
  assert.deepEqual(released, []);
});

test('editing while a close prompt is visible prevents discarding newer content', async () => {
  const { session, id, buffer } = setup();
  buffer.setValue('first');
  assert.equal(await session.close(id, async () => {
    buffer.setValue('newer');
    return 'discard';
  }), false);
  assert.equal(buffer.getValue(), 'newer');
});

test('quit rechecks all documents after a save decision changes another document', async () => {
  const { session, id, buffer, released } = setup();
  buffer.setValue('first');
  const second = session.newDocument();
  session.getBuffer(second).setValue('second');
  assert.equal(await session.prepareQuit(async () => {
    buffer.setValue('first changed again');
    return 'discard';
  }), false);
  assert.deepEqual(released, []);
  assert.equal(session.getBuffer(id).getValue(), 'first changed again');
});

test('reopening the same file activates its current model without replacing edits', async () => {
  const file = { id: 'disk-id', name: 'file.txt', path: '/file.txt', encoding: 'utf-8', text: 'original' };
  const { session } = setup({ openDocuments: async () => ({ documents: [file], errors: [] }) });
  assert.equal((await session.open()).opened, true);
  session.getBuffer(file.id).setValue('local edit');
  await session.open();
  assert.equal(session.getSnapshot().documents.length, 2);
  assert.equal(session.getBuffer(file.id).getValue(), 'local edit');
  assert.equal(session.getSnapshot().activeId, file.id);
});

test('cancelled file selection reports no opened document and preserves the current model and tab', async () => {
  const { session, id, buffer } = setup({ openDocuments: async () => ({ documents: [], errors: [] }) });
  buffer.setValue('继续保留的未保存正文');
  const snapshot = session.getSnapshot();
  assert.deepEqual(await session.open(), { errors: [], opened: false });
  assert.equal(session.getSnapshot(), snapshot);
  assert.equal(session.activeId, id);
  assert.equal(session.getBuffer(id), buffer);
  assert.equal(buffer.getValue(), '继续保留的未保存正文');
});

test('documents preserve independent contents across tab changes', () => {
  const { session, id, buffer } = setup();
  buffer.setValue('first');
  const second = session.newDocument();
  session.getBuffer(second).setValue('second');
  session.activate(id);
  assert.equal(session.getBuffer(id).getValue(), 'first');
  assert.equal(session.getBuffer(second).getValue(), 'second');
});

test('fifty protected tabs block creation and rejected native file handles are released', async () => {
  const { session, released, platform } = setup();
  for (let i = 1; i < MAX_TABS; i += 1) session.newDocument();
  for (const { metadata } of session.entries.values()) metadata.pinned = true;
  assert.throws(() => session.newDocument(), (error) => error.code === 'tabLimit');
  platform.openDocuments = async () => ({ documents: [{ id: 'overflow', name: 'overflow.txt', text: '' }], errors: [] });
  assert.equal((await session.open()).errors[0].code, 'tabLimit');
  assert.deepEqual(released, ['overflow']);
  assert.equal(session.getSnapshot().documents.length, MAX_TABS);
});
