import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './documentTestSupport.js';

const file = { id: 'disk', text: '中文\r\n第二行\r\n', path: '/file.txt', name: 'file.txt', encoding: 'gbk', version: 'old' };

test('chosen untitled encoding waits for save and does not mark text modified', async () => {
  let request;
  const { session, id } = setup({ saveDocument: async (input) => {
    request = input;
    return { ...file, encoding: input.encoding };
  } });
  await session.saveEncoding(id, 'gbk');
  assert.equal(request, undefined);
  assert.equal(session.getSnapshot().documents[0].encoding, 'gbk');
  assert.equal(session.getSnapshot().documents[0].dirty, false);
  await session.save(id);
  assert.equal(request.encoding, 'gbk');
});

test('failed encoding save preserves text and previous encoding', async () => {
  const { session, buffer } = setup({ saveDocument: async () => { throw { code: 'unrepresentable' }; } });
  const id = session.add({ ...file, encoding: 'utf-8' });
  session.getBuffer(id).setValue('中文😀');
  await assert.rejects(session.saveEncoding(id, 'gbk'), (error) => error.code === 'unrepresentable');
  const active = session.getSnapshot().documents.find((document) => document.id === id);
  assert.equal(active.encoding, 'utf-8');
  assert.equal(active.dirty, true);
  assert.equal(session.getBuffer(id).getValue(), '中文😀');
  assert.equal(buffer.getValue(), '');
});

test('redecode refuses modified documents before asking native service', async () => {
  let calls = 0;
  const { session } = setup({ redecodeDocument: async () => { calls += 1; } });
  const id = session.add(file);
  session.getBuffer(id).setValue('unsaved');
  await assert.rejects(session.redecode(id, 'utf-8'), (error) => error.code === 'unsavedRedecode');
  assert.equal(calls, 0);
});

test('redecode is bound to the original document even after switching tabs', async () => {
  let resolve;
  const { session, id: blank } = setup({ redecodeDocument: () => new Promise((done) => { resolve = done; }) });
  const id = session.add(file);
  const pending = session.redecode(id, 'utf-8');
  session.activate(blank);
  resolve({ ...file, text: '重新读到的中文\n', encoding: 'utf-8', version: 'new' });
  assert.equal(await pending, true);
  assert.equal(session.getBuffer(id).getValue(), '重新读到的中文\n');
  assert.equal(session.getBuffer(blank).getValue(), '');
  assert.equal(session.getSnapshot().activeId, blank);
  const document = session.getSnapshot().documents.find((item) => item.id === id);
  assert.equal(document.dirty, false);
  assert.equal(document.eol, 'LF');
  assert.equal(document.version, 'new');
});

test('editing during decode keeps newer text and the original save version', async () => {
  let resolve;
  const { session } = setup({ redecodeDocument: () => new Promise((done) => { resolve = done; }) });
  const id = session.add(file);
  const pending = session.redecode(id, 'utf-8');
  session.getBuffer(id).setValue('读取时继续编辑');
  resolve({ ...file, text: 'from disk', encoding: 'utf-8', version: 'new' });
  await assert.rejects(pending, (error) => error.code === 'documentChanged');
  assert.equal(session.getBuffer(id).getValue(), '读取时继续编辑');
  assert.equal(session.getSnapshot().documents.find((item) => item.id === id).version, 'old');
});

test('line ending conversion is dirty, saves CR bytes and restores metadata on undo', async () => {
  let request;
  const { session } = setup({ saveDocument: async (input) => { request = input; return file; } });
  const id = session.add(file);
  const buffer = session.getBuffer(id);
  const oldVersion = buffer.getAlternativeVersionId();
  session.convertLineEnding(id, 'CR');
  assert.equal(session.getSnapshot().documents.find((item) => item.id === id).dirty, true);
  await session.save(id);
  assert.equal(request.text, '中文\r第二行\r');
  assert.equal(request.version, 'old');
  buffer.undoTo(file.text, oldVersion);
  assert.equal(session.getSnapshot().documents.find((item) => item.id === id).eol, 'CRLF');
  assert.equal(session.getSnapshot().documents.find((item) => item.id === id).dirty, true);
});
