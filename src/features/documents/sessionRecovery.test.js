import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './documentTestSupport.js';
import { captureOpenTabs } from './sessionRecovery.js';
import { SessionPersistence } from './SessionPersistence.js';

test('startup restores draft text, saved baseline, order, pin, encoding, ending and selected file', async () => {
  const { session } = setup({ restoreOpenTabs: async () => ({ documents: [
    { id: 'disk', name: 'source.txt', path: '/source.txt', text: '最新磁盘内容', encoding: 'utf-8', version: 'new-disk', pinned: true },
    { id: 'draft', name: 'Untitled-9', text: '草稿\r\n第二行', savedText: '原文', eol: 'CRLF', encoding: 'gbk', pinned: false },
  ], activeId: 'disk', warning: null }) });
  await session.restoreOpenTabs();
  assert.deepEqual(session.getSnapshot().documents.map((doc) => doc.id), ['disk', 'draft']);
  assert.equal(session.activeId, 'disk');
  const draft = session.entries.get('draft');
  assert.equal(draft.metadata.dirty, true);
  assert.equal(draft.metadata.encoding, 'gbk');
  assert.equal(draft.metadata.eol, 'CRLF');
  assert.equal(draft.savedText, '原文');
  assert.equal(session.entries.get('disk').metadata.dirty, false);
  assert.equal(session.entries.get('disk').metadata.pinned, true);
  assert.deepEqual(captureOpenTabs(session).items[1], { kind: 'untitled', id: 'draft', name: 'Untitled-9',
    pinned: false, text: '草稿\r\n第二行', savedText: '原文', encoding: 'gbk', eol: 'CRLF' });
  draft.buffer.undoTo('原文', draft.savedVersion);
  assert.equal(draft.metadata.dirty, false);
  assert.equal(session.getSnapshot().documents[1].eol, 'CRLF'); // main detects single-line text as CRLF
  const next = session.newDocument();
  assert.equal(session.entries.get(next).metadata.name, 'Untitled-10');
});

test('disk entries contain opaque file ids, and keep the edited text without accepting disk paths', async () => {
  const { session } = setup();
  session.add({ id: 'file', name: 'file.txt', path: '/private/file.txt', text: 'disk' });
  session.getBuffer('file').setValue('unsaved disk content');
  session.togglePin('file');
  const item = captureOpenTabs(session).items.at(-1);
  assert.deepEqual(item, { kind: 'draft', id: 'file', name: 'file.txt', pinned: true, version: null,
    contents: { text: 'unsaved disk content', encoding: 'utf-8', eol: 'CRLF' } });
});

test('late restoration never overwrites edits or newly opened tabs, and releases returned disk records', async () => {
  let resolve;
  const { session, buffer, released } = setup({ restoreOpenTabs: () => new Promise((done) => { resolve = done; }) });
  const restoring = session.restoreOpenTabs();
  buffer.setValue('启动期间的新内容');
  resolve({ documents: [{ id: 'old-file', path: '/old.txt', name: 'old.txt', text: 'old' }], activeId: 'old-file' });
  await restoring;
  assert.equal(buffer.getValue(), '启动期间的新内容');
  assert.deepEqual(released, ['old-file']);
  assert.equal(session.recoveryReady, false);
  assert.equal(session.getSnapshot().recoveryWarning, 'documentChanged');
});

test('failed restore does not save a blank session over the original record', async () => {
  let writes = 0;
  const { session } = setup({ restoreOpenTabs: async () => { throw { detail: '旧记录无法读取' }; },
    saveOpenTabs: async () => { writes += 1; } });
  await session.restoreOpenTabs();
  const persistence = new SessionPersistence(session);
  persistence.start();
  await persistence.flush();
  assert.equal(writes, 0);
  assert.equal(session.restoring, false);
  assert.equal(session.getSnapshot().recoveryWarning, '旧记录无法读取');
  persistence.dispose();
});

test('closing a draft removes it from subsequent recovery records', async () => {
  const { session, id, buffer } = setup();
  buffer.setValue('不再恢复');
  const second = session.newDocument();
  await session.close(id, async () => 'discard');
  assert.deepEqual(captureOpenTabs(session).items.map((item) => item.id), [second]);
});

test('healthy recovery preserves pinned drafts and quits without a save dialog', async () => {
  const { session, id, buffer, released } = setup();
  session.recoveryReady = true;
  buffer.setValue('退出后恢复的中文'); session.togglePin(id);
  let captured;
  assert.equal(await session.prepareQuit(() => assert.fail('unexpected save dialog'),
    async () => { captured = captureOpenTabs(session); }), true);
  assert.equal(captured.items[0].text, '退出后恢复的中文');
  assert.deepEqual(released, []);
});

test('failed or cancelled quit save keeps every tab; a successful quit records the new file', async () => {
  const { session, id, buffer, platform } = setup({ saveDocument: async () => null });
  buffer.setValue('未保存');
  assert.equal(await session.prepareQuit(async () => 'save'), false);
  platform.saveDocument = async () => { throw new Error('disk full'); };
  await assert.rejects(session.prepareQuit(async () => 'save'), /disk full/);
  assert.equal(session.entries.size, 1);
  platform.saveDocument = async () => ({ path: '/new.txt', name: 'new.txt', encoding: 'utf-8', version: 'saved' });
  let captured;
  assert.equal(await session.prepareQuit(async () => 'save', async () => { captured = captureOpenTabs(session); }), true);
  assert.equal(captured.items[0].kind, 'file');
  assert.equal(session.getBuffer(id), buffer);
});

test('editing during final recovery write cancels quitting', async () => {
  const { session, buffer } = setup();
  let writes = 0;
  assert.equal(await session.prepareQuit(async () => 'discard', async () => {
    if (++writes === 1) buffer.setValue('退出前又输入');
  }), false);
  assert.equal(buffer.getValue(), '退出前又输入');
});

test('recovery writes run in order; failure is visible and retry clears only the write warning', async () => {
  const requests = [];
  let resolveFirst;
  const { session, buffer, platform } = setup({ saveOpenTabs: (request) => {
    requests.push(request);
    return requests.length === 1 ? new Promise((resolve) => { resolveFirst = resolve; }) : Promise.resolve();
  } });
  session.recoveryReady = true;
  const persistence = new SessionPersistence(session);
  buffer.setValue('第一版');
  const first = persistence.flush();
  await Promise.resolve();
  buffer.setValue('第二版');
  const second = persistence.flush();
  assert.equal(requests.length, 1);
  resolveFirst();
  await Promise.all([first, second]);
  assert.equal(requests[0].items[0].text, '第一版');
  assert.equal(requests[1].items[0].text, '第二版');
  platform.saveOpenTabs = async () => { throw new Error('record write failed'); };
  await persistence.flush();
  assert.equal(session.persistenceWarning, 'record write failed');
  platform.saveOpenTabs = async () => {};
  await persistence.flush();
  assert.equal(session.persistenceWarning, null);
  persistence.dispose();
});

test('rapid edits are saved once with the latest draft; disposing cancels the pending startup write', async () => {
  let written;
  const arrived = new Promise((resolve) => { written = resolve; });
  let calls = 0;
  const { session, buffer } = setup({ saveOpenTabs: async (request) => { calls += 1; written(request); } });
  session.recoveryReady = true;
  const persistence = new SessionPersistence(session, 5);
  persistence.start();
  buffer.setValue('第一版');
  buffer.setValue('最新草稿');
  const request = await arrived;
  assert.equal(request.items[0].text, '最新草稿');
  assert.equal(calls, 1);
  persistence.dispose();
  const cancelled = new SessionPersistence(session, 5);
  cancelled.start();
  cancelled.dispose();
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(calls, 1);
});

test('recovered edits remain dirty even if a named file was deleted and the draft text is empty', async () => {
  const { session } = setup({ restoreOpenTabs: async () => ({ documents: [
    {id: 'missing', path: null, name: 'lost.txt', text: '', restoreDirty: true, savedText: null},
  ], activeId: 'missing' }) });
  await session.restoreOpenTabs();
  assert.equal(session.entries.get('missing').metadata.dirty, true);
});
