import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './documentTestSupport.js';

test('recent-file selection uses an opaque record ID and preserves current edits on duplicate open', async () => {
  let opened;
  const file = { id: 'disk', path: '/file.txt', name: 'file.txt', text: 'disk text' };
  const { session } = setup({
    listRecentDocuments: async () => ({ documents: [{ id: 'recent-id', path: '/file.txt', name: 'file.txt' }], warning: null }),
    openRecentDocument: async (id) => { opened = id; return file; },
  });
  await session.refreshRecent();
  await session.openRecent('recent-id');
  session.getBuffer('disk').setValue('我的修改');
  await session.openRecent('recent-id');
  assert.equal(opened, 'recent-id');
  assert.equal(session.getBuffer('disk').getValue(), '我的修改');
  assert.equal(session.getSnapshot().activeId, 'disk');
});

test('missing recent file leaves current text and recent records intact', async () => {
  const records = [{ id: 'recent-id', path: '/missing.txt', name: 'missing.txt' }];
  const { session, buffer } = setup({
    listRecentDocuments: async () => ({ documents: records }),
    openRecentDocument: async () => { throw new Error('missing file'); },
  });
  buffer.setValue('正在编辑的中文');
  await session.refreshRecent();
  await assert.rejects(session.openRecent('recent-id'), /missing file/);
  assert.equal(buffer.getValue(), '正在编辑的中文');
  assert.deepEqual(session.getSnapshot().recent, records);
});

test('clearing recent records does not release or modify open documents', async () => {
  const { session, buffer, released } = setup({ clearRecentDocuments: async () => ({ documents: [], warning: null }) });
  buffer.setValue('保留内容');
  await session.clearRecent();
  assert.equal(buffer.getValue(), '保留内容');
  assert.equal(session.getSnapshot().documents[0].dirty, true);
  assert.deepEqual(released, []);
});

test('recent-record persistence failure does not make a successful save fail', async () => {
  const { session, id, buffer } = setup({ listRecentDocuments: async () => { throw new Error('configuration is readonly'); } });
  buffer.setValue('已写入内容');
  assert.equal(await session.save(id), true);
  assert.equal(session.getSnapshot().documents[0].dirty, false);
  assert.match(session.getSnapshot().recentWarning, /readonly/);
});

test('already open recent file can be activated with twenty tabs', async () => {
  const file = { id: 'disk', path: '/file.txt', name: 'file.txt', text: 'disk' };
  const { session } = setup({ openRecentDocument: async () => file });
  session.add(file);
  session.recent = [{ id: 'recent-id', path: file.path }];
  for (let index = 2; index < 20; index += 1) session.newDocument();
  await session.openRecent('recent-id');
  assert.equal(session.getSnapshot().documents.length, 20);
  assert.equal(session.getSnapshot().activeId, 'disk');
});
