import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './documentTestSupport.js';

function disk(session) {
  session.add({ id: 'disk', path: '/disk.txt', name: 'disk.txt', text: 'old', encoding: 'utf-8', version: 'v1' });
  session.getBuffer('disk').setValue('automatic text');
  return session.entries.get('disk');
}

function document(version = 'v2') {
  return { id: 'disk', path: '/disk.txt', name: 'disk.txt', encoding: 'utf-8', version, bom: false };
}

test('manual Save As waits for automatic saving and captures its own latest text and disk version', async () => {
  let finishAuto, manualRequest;
  const { session } = setup({ autoSaveDocument: () => new Promise((resolve) => { finishAuto = resolve; }),
    saveDocument: async (request) => { manualRequest = request; return { ...document('v3'), path: '/copy.txt', encoding: 'utf-16le' }; } });
  const entry = disk(session);
  const automatic = session.save('disk', { automatic: true });
  const manual = session.save('disk', { saveAs: true, encoding: 'utf-16le' });
  assert.notEqual(manual, automatic);
  entry.buffer.setValue('latest manual text');
  assert.equal(manualRequest, undefined);
  finishAuto({ document: document(), warning: null });
  assert.equal((await automatic).saved, true);
  assert.equal(await manual, true);
  assert.equal(manualRequest.text, 'latest manual text');
  assert.equal(manualRequest.version, 'v2');
  assert.equal(manualRequest.saveAs, true);
  assert.equal(manualRequest.encoding, 'utf-16le');
  assert.equal(entry.metadata.lastSaveKind, 'manual');
  assert.equal(entry.metadata.dirty, false);
});

test('failed automatic saving still allows an already requested manual save to run', async () => {
  let failAuto, calls = 0;
  const { session } = setup({ autoSaveDocument: () => new Promise((resolve, reject) => { failAuto = reject; }),
    saveDocument: async () => { calls += 1; return document(); } });
  disk(session);
  const automatic = session.save('disk', { automatic: true });
  const failure = assert.rejects(automatic, (error) => error.code === 'io');
  const manual = session.save('disk');
  failAuto({ code: 'io' });
  await failure;
  assert.equal(await manual, true);
  assert.equal(calls, 1);
});

test('closing waits for the queued manual request after automatic saving before releasing its native record', async () => {
  let finishAuto, finishManual, started;
  const manualStarted = new Promise((resolve) => { started = resolve; });
  const { session, released } = setup({ autoSaveDocument: () => new Promise((resolve) => { finishAuto = resolve; }),
    saveDocument: () => new Promise((resolve) => { finishManual = resolve; started(); }) });
  disk(session);
  const automatic = session.save('disk', { automatic: true });
  const manual = session.save('disk', { saveAs: true });
  const closing = session.close('disk', () => assert.fail('saved content needs no discard prompt'));
  finishAuto({ document: document(), warning: null });
  await automatic;
  await manualStarted;
  assert.equal(typeof finishManual, 'function');
  assert.deepEqual(released, []);
  finishManual(document('v3'));
  assert.equal(await manual, true);
  assert.equal(await closing, true);
  assert.deepEqual(released, ['disk']);
});

test('automatic saving never reuses a manual promise or saves a new, editor-readonly or clean document', async () => {
  let finish, writes = 0;
  const { session, id } = setup({ saveDocument: () => new Promise((resolve) => { finish = resolve; }),
    autoSaveDocument: async () => { writes += 1; return { document: document(), warning: null }; } });
  const entry = disk(session);
  const manual = session.save('disk');
  assert.deepEqual(await session.save('disk', { automatic: true }), { saved: false, warning: null });
  assert.deepEqual(await session.save(id, { automatic: true }), { saved: false, warning: null });
  finish(document()); await manual;
  assert.deepEqual(await session.save('disk', { automatic: true }), { saved: false, warning: null });
  entry.buffer.setValue('dirty'); entry.metadata.readOnlyInEditor = true;
  assert.deepEqual(await session.save('disk', { automatic: true }), { saved: false, warning: null });
  assert.equal(writes, 0);
});

test('synchronous platform failures release exact busy records and permit retry', async () => {
  const { session } = setup({ autoSaveDocument: () => { throw { code: 'io' }; } });
  const entry = disk(session);
  await assert.rejects(session.save('disk', { automatic: true }), (error) => error.code === 'io');
  assert.equal(session.saves.size, 0);
  assert.equal(session.saveKinds.size, 0);
  assert.equal(entry.metadata.saving, false);
  assert.equal(entry.metadata.dirty, true);
  session.platform.autoSaveDocument = async () => ({ document: document(), warning: null });
  assert.equal((await session.save('disk', { automatic: true })).saved, true);
});

test('queued manual saving cannot apply to a removed and replaced model with the same ID', async () => {
  let finish, manualCalls = 0;
  const { session } = setup({ autoSaveDocument: () => new Promise((resolve) => { finish = resolve; }),
    saveDocument: async () => { manualCalls += 1; return document(); } });
  disk(session);
  const automatic = session.save('disk', { automatic: true });
  const manual = session.save('disk');
  session.remove('disk');
  const replacement = disk(session);
  finish({ document: document(), warning: null });
  assert.equal((await automatic).saved, false);
  assert.equal(await manual, false);
  assert.equal(manualCalls, 0);
  assert.equal(replacement.metadata.dirty, true);
});

test('late native success after disposal cannot update metadata or start queued manual saving', async () => {
  let finish;
  const { session } = setup({ autoSaveDocument: () => new Promise((resolve) => { finish = resolve; }),
    saveDocument: () => assert.fail('disposed session') });
  const entry = disk(session);
  const automatic = session.save('disk', { automatic: true });
  const manual = session.save('disk');
  session.dispose();
  finish({ document: document(), warning: null });
  assert.equal((await automatic).saved, false);
  assert.equal(await manual, false);
  assert.equal(entry.metadata.version, 'v1');
  assert.equal(session.saves.size, 0);
});
