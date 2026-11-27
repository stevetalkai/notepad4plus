import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './documentTestSupport.js';

test('pinned tabs keep their position and cannot close directly', async () => {
  const { session, id, released } = setup();
  const second = session.newDocument();
  session.togglePin(second);
  assert.deepEqual(session.getSnapshot().documents.map((item) => item.id), [id, second]);
  await assert.rejects(session.close(second, async () => 'discard'), (error) => error.code === 'pinnedTab');
  assert.deepEqual(released, []);
  assert.equal(await session.closeTabs({ scope: 'all' }, async () => 'discard'), true);
  assert.deepEqual(session.getSnapshot().documents.map((item) => item.id), [second]);
});

test('close right uses current tab order and preserves active model and pinned tabs', async () => {
  const { session, id, buffer } = setup();
  const second = session.newDocument();
  const third = session.newDocument();
  const fourth = session.newDocument();
  session.togglePin(fourth);
  session.moveDocument(third, 0);
  session.activate(id);
  assert.equal(session.getBuffer(id), buffer);
  await session.closeTabs({ scope: 'right', anchorId: id }, async () => 'discard');
  assert.deepEqual(session.getSnapshot().documents.map((item) => item.id), [third, id, fourth]);
  assert.equal(session.getSnapshot().activeId, id);
  assert.equal(session.getBuffer(second), null);
});

test('one batch prompt covers all modified tabs; cancellation releases none', async () => {
  const { session, id, buffer, released } = setup();
  buffer.setValue('first');
  const second = session.newDocument();
  session.getBuffer(second).setValue('second');
  let prompted;
  assert.equal(await session.closeTabs({ scope: 'all' }, async (documents) => { prompted = documents; return 'cancel'; }), false);
  assert.deepEqual(prompted.map((item) => item.id), [id, second]);
  assert.deepEqual(released, []);
});

test('any failed batch save keeps every tab open', async () => {
  const { session, id, buffer, released } = setup({ saveDocument: async (request) => {
    if (request.id !== id) throw new Error('disk full');
    return { path: '/one.txt', name: 'one.txt', encoding: 'utf-8' };
  } });
  buffer.setValue('first');
  const second = session.newDocument();
  session.getBuffer(second).setValue('second');
  await assert.rejects(session.closeTabs({ scope: 'all' }, async () => 'save'), /disk full/);
  assert.equal(session.getSnapshot().documents.length, 2);
  assert.deepEqual(released, []);
  assert.equal(session.getBuffer(second).getValue(), 'second');
});

test('new edits during later batch saves prevent closing earlier saved tabs', async () => {
  const { session, id, buffer, released, platform } = setup();
  buffer.setValue('first');
  const second = session.newDocument();
  session.getBuffer(second).setValue('second');
  platform.saveDocument = async (request) => {
    if (request.id === second) buffer.setValue('first edited again');
    return { path: `/${request.id}.txt`, name: `${request.id}.txt`, encoding: 'utf-8' };
  };
  assert.equal(await session.closeTabs({ scope: 'all' }, async () => 'save'), false);
  assert.deepEqual(released, []);
  assert.equal(session.getBuffer(id).getValue(), 'first edited again');
});

test('quitting still checks modified pinned tabs', async () => {
  const { session, id, buffer, released } = setup();
  session.togglePin(id);
  buffer.setValue('pinned edit');
  assert.equal(await session.prepareQuit(async () => 'cancel'), false);
  assert.deepEqual(released, []);
});

test('reopen discarded untitled restores text, name, encoding and dirty state', async () => {
  const { session, id, buffer } = setup();
  await session.saveEncoding(id, 'gbk');
  buffer.setValue('关闭时的中文');
  await session.close(id, async () => 'discard');
  assert.equal(session.getSnapshot().canReopen, true);
  await session.reopenClosed();
  const restored = session.getSnapshot().documents.at(-1);
  assert.equal(restored.name, 'Untitled-1');
  assert.equal(restored.encoding, 'gbk');
  assert.equal(restored.dirty, true);
  assert.equal(restored.eol, 'LF');
  assert.equal(session.getBuffer(restored.id).getValue(), '关闭时的中文');
  assert.equal(session.getSnapshot().canReopen, false);
});

test('failed disk reopen retains the closed entry for retry', async () => {
  const { session, platform } = setup({ reopenDocument: async () => { throw new Error('missing file'); } });
  const id = session.add({ id: 'disk', path: '/file.txt', name: 'file.txt', text: 'old', encoding: 'utf-8' });
  await session.close(id, async () => 'discard');
  await assert.rejects(session.reopenClosed(), /missing file/);
  assert.equal(session.getSnapshot().canReopen, true);
  platform.reopenDocument = async () => ({ id: 'disk-new', path: '/file.txt', name: 'file.txt', text: 'new disk text', encoding: 'utf-8' });
  await session.reopenClosed();
  assert.equal(session.getBuffer('disk-new').getValue(), 'new disk text');
});

test('closed history is limited to ten entries', async () => {
  const { session } = setup();
  for (let index = 0; index < 12; index += 1) {
    const id = session.newDocument();
    await session.close(id, async () => 'discard');
  }
  assert.equal(session.closed.length, 10);
});
