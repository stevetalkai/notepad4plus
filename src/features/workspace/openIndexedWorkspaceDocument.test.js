import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../documents/documentTestSupport.js';
import { MAX_TABS } from '../documents/DocumentSession.js';
import { documentText } from '../documents/formatOperations.js';
import { normalizedModel } from '../documents/undoableModelTestSupport.js';
import { attachBufferFormatting } from '../editor/bufferFormatting.js';
import { openIndexedWorkspaceDocument } from './openIndexedWorkspaceDocument.js';
import { deferred, root } from './workspaceTestSupport.js';

const source = { id: 'file-id', name: 'a.txt', path: '/root/a.txt', text: '第一行\r\n中文🙂\n第三行\r',
  encoding: 'gbk', version: 'original', bom: false };
function fixture(overrides = {}) {
  const calls = [], reads = [];
  const f = setup({ openWorkspaceIndexFile: async (request) => { calls.push(request); return source; },
    readDiskDocument: async (id) => { reads.push(['read', id]); return { ticket: 'ticket', document: source }; },
    acceptDiskDocument: async (id, ticket) => { reads.push(['accept', id, ticket]); return source; }, ...overrides });
  f.session.createBuffer = (file) => attachBufferFormatting(normalizedModel(file.text), file);
  let current = { ...root(), generation: 1 }, cancelled = false;
  const workspace = { capture: () => current, isCurrent: (captured) => !!current && current === captured,
    replaceRoot() { current = { ...root(), generation: current?.generation + 1 }; }, close() { current = null; } };
  const file = { id: 'index-id', path: source.path, name: source.name, relativePath: 'a.txt' };
  const expectedRoot = current;
  return { ...f, workspace, file, calls, reads, cancel: () => { cancelled = true; },
    open: () => openIndexedWorkspaceDocument({ session: f.session, workspace, file, expectedRoot, isCancelled: () => cancelled }) };
}

test('a new indexed file uses normal document acceptance and preserves mixed endings and encoding', async () => {
  const f = fixture();
  assert.deepEqual(await f.open(), { opened: true, errors: [] });
  const entry = f.session.entries.get(source.id);
  assert.equal(documentText(entry), source.text);
  assert.equal(entry.metadata.version, source.version);
  assert.equal(entry.metadata.encoding, source.encoding);
  assert.equal(entry.metadata.dirty, false);
  assert.equal(f.session.activeId, source.id);
  assert.deepEqual(f.calls, [{ workspaceId: root().id, fileId: 'index-id' }]);
  assert.deepEqual(f.released, []);
});

test('dirty existing files retain the same model and undo history without native reads', async () => {
  const f = fixture(); f.session.add(source);
  const entry = f.session.entries.get(source.id), model = entry.buffer;
  model.replaceUndoable('用户编辑', 'LF');
  const before = { ...entry.metadata }, savedVersion = entry.savedVersion;
  f.session.activate(f.id);
  assert.equal((await f.open()).opened, true);
  assert.equal(f.session.getBuffer(source.id), model);
  assert.deepEqual(entry.metadata, before);
  assert.equal(entry.savedVersion, savedVersion);
  assert.equal(f.session.activeId, source.id);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.reads, []);
  assert.equal(model.undo(), true);
  assert.equal(documentText(entry), source.text);
});

test('clean existing files use the normal disk replacement and retain their editor model', async () => {
  const changed = { ...source, text: '磁盘新正文\r\n第二行', version: 'changed' };
  const f = fixture({ readDiskDocument: async () => ({ ticket: 'ticket', document: changed }),
    acceptDiskDocument: async () => changed });
  f.session.add(source);
  const entry = f.session.entries.get(source.id), model = entry.buffer;
  f.session.activate(f.id);
  assert.equal((await f.open()).opened, true);
  assert.equal(f.session.getBuffer(source.id), model);
  assert.equal(documentText(entry), changed.text);
  assert.equal(entry.metadata.version, changed.version);
  assert.equal(entry.metadata.dirty, false);
  assert.deepEqual(f.calls, []);
  assert.equal(entry.savedVersion, model.getAlternativeVersionId());
  assert.equal(model.undo(), false);
});

test('saving or disk-reading existing files activate without another read', async () => {
  for (const busy of ['save', 'read']) {
    const f = fixture(); f.session.add(source);
    const entry = f.session.entries.get(source.id), before = { ...entry.metadata };
    if (busy === 'save') f.session.saves.set(source.id, Promise.resolve());
    else f.session.diskReads.add(source.id);
    assert.equal((await f.open()).opened, true);
    assert.deepEqual(f.reads, []);
    assert.deepEqual(entry.metadata, before);
  }
});

test('cancel, root change and edits during clean reload do not apply the pending disk text', async () => {
  for (const race of ['cancel', 'root', 'path', 'edit', 'model']) {
    const waiting = deferred(), f = fixture({ readDiskDocument: () => waiting.promise }); f.session.add(source);
    const entry = f.session.entries.get(source.id), model = entry.buffer;
    const opening = f.open();
    if (race === 'cancel') f.cancel();
    else if (race === 'root') f.workspace.replaceRoot();
    else if (race === 'path') entry.metadata.path = '/saved/new.txt';
    else if (race === 'edit') model.replaceUndoable('新编辑', 'LF');
    else entry.buffer = f.buffer;
    waiting.resolve({ ticket: 'ticket', document: { ...source, text: '不得应用' } });
    if (race === 'cancel') assert.equal(await opening, null);
    else await assert.rejects(opening, (error) => error.code === (race === 'root' ? 'workspaceChanged' : 'documentChanged'));
    assert.equal(documentText({ ...entry, buffer: model }), race === 'edit' ? '新编辑' : source.text);
    assert.deepEqual(f.reads, []);
    assert.equal(f.session.diskReads.size, 0);
  }
});

test('cancel and root changes while opening release only a newly registered unclaimed file', async () => {
  for (const race of ['cancel', 'root', 'close']) {
    const waiting = deferred(), f = fixture({ openWorkspaceIndexFile: () => waiting.promise });
    const opening = f.open();
    if (race === 'cancel') f.cancel();
    else if (race === 'root') f.workspace.replaceRoot();
    else f.workspace.close();
    waiting.resolve(source);
    if (race === 'cancel') assert.equal(await opening, null);
    else await assert.rejects(opening, (error) => error.code === 'workspaceChanged');
    assert.equal(f.session.entries.has(source.id), false);
    assert.equal(f.session.activeId, f.id);
    assert.deepEqual(f.released, [source.id]);
  }
});

test('a late file claimed by another opening keeps that model, text and native ID', async () => {
  const waiting = deferred(), f = fixture({ openWorkspaceIndexFile: () => waiting.promise });
  const opening = f.open();
  f.session.add(source);
  const entry = f.session.entries.get(source.id);
  entry.buffer.replaceUndoable('另一个操作的新正文', 'LF');
  f.session.activate(f.id); waiting.resolve(source);
  assert.equal((await opening).opened, true);
  assert.equal(f.session.getBuffer(source.id), entry.buffer);
  assert.equal(entry.buffer.getValue(), '另一个操作的新正文');
  assert.deepEqual(f.released, []);
});

test('cancellation cannot release a late reply already owned by another opening', async () => {
  const waiting = deferred(), f = fixture({ openWorkspaceIndexFile: () => waiting.promise });
  const opening = f.open(); f.session.add(source); f.cancel(); waiting.resolve(source);
  assert.equal(await opening, null);
  assert.equal(f.session.entries.has(source.id), true);
  assert.deepEqual(f.released, []);
});

test('a reply with a different path does not activate or overwrite an existing document', async () => {
  const waiting = deferred(), f = fixture({ openWorkspaceIndexFile: () => waiting.promise });
  const opening = f.open();
  f.session.add({ ...source, path: '/saved/elsewhere.txt', text: '另存后的正文' });
  f.session.activate(f.id); waiting.resolve(source);
  await assert.rejects(opening, (error) => error.code === 'documentChanged');
  assert.equal(f.session.activeId, f.id);
  assert.equal(documentText(f.session.entries.get(source.id)), '另存后的正文');
  assert.deepEqual(f.released, []);
});

test('changes during recent-file bookkeeping cannot reactivate or report the old target as successfully opened', async () => {
  for (const race of ['active', 'edit', 'version', 'path', 'model', 'closed']) {
    const waiting = deferred(), f = fixture({ listRecentDocuments: () => waiting.promise });
    const opening = f.open(); await Promise.resolve();
    const entry = f.session.entries.get(source.id);
    assert.ok(entry);
    if (race === 'active') f.session.activate(f.id);
    else if (race === 'edit') entry.buffer.replaceUndoable('等待期间的新编辑', 'LF');
    else if (race === 'version') entry.metadata.version = 'saved-now';
    else if (race === 'path') entry.metadata.path = '/new/path.txt';
    else if (race === 'model') entry.buffer = f.buffer;
    else f.session.remove(source.id);
    waiting.resolve({ documents: [] });
    await assert.rejects(opening, (error) => error.code === 'documentChanged');
    if (race === 'active') assert.equal(f.session.activeId, f.id);
    if (race === 'edit') assert.equal(entry.buffer.getValue(), '等待期间的新编辑');
    assert.deepEqual(f.released, []);
  }
});

test('cancel after installation leaves session-owned text intact and returns no locator success', async () => {
  const waiting = deferred(), f = fixture({ listRecentDocuments: () => waiting.promise });
  const opening = f.open(); await Promise.resolve();
  const entry = f.session.entries.get(source.id); f.cancel(); waiting.resolve({ documents: [] });
  assert.equal(await opening, null);
  assert.equal(f.session.entries.get(source.id), entry);
  assert.equal(documentText(entry), source.text);
  assert.deepEqual(f.released, []);
});

test('normal tab-limit and model creation failures retain normal cleanup ownership', async () => {
  const f = fixture();
  for (let count = 1; count < MAX_TABS; count++) f.session.newDocument();
  for (const { metadata } of f.session.entries.values()) metadata.pinned = true;
  const activeId = f.session.activeId;
  assert.deepEqual(await f.open(), { opened: false, errors: [{ code: 'tabLimit', detail: source.name }] });
  assert.equal(f.session.activeId, activeId);
  assert.deepEqual(f.released, [source.id]);
  const broken = fixture(); broken.session.createBuffer = () => { throw new Error('model unavailable'); };
  await assert.rejects(broken.open(), /model unavailable/);
  assert.deepEqual(broken.released, [source.id]);
  assert.equal(broken.session.activeId, broken.id);
});

test('native failure remains retryable and a cancelled failure is ignored', async () => {
  const failure = { code: 'permission', detail: 'generated sample' };
  const f = fixture({ openWorkspaceIndexFile: async () => { throw failure; } });
  await assert.rejects(f.open(), (error) => error === failure);
  assert.equal(f.session.activeId, f.id);
  const waiting = deferred(), cancelled = fixture({ openWorkspaceIndexFile: () => waiting.promise });
  const opening = cancelled.open(); cancelled.cancel(); waiting.reject(failure);
  assert.equal(await opening, null);
  assert.deepEqual(cancelled.released, []);
});

test('indexed open at fifty tabs captures the installed file after automatic closure', async () => {
  const f = fixture();
  for (let count = 1; count < MAX_TABS; count++) f.session.newDocument();
  const oldest = [...f.session.entries.keys()][0];
  assert.deepEqual(await f.open(), { opened: true, errors: [] });
  assert.equal(f.session.entries.size, MAX_TABS);
  assert.equal(f.session.entries.has(oldest), false);
  assert.equal(f.session.activeId, source.id);
  assert.equal(documentText(f.session.entries.get(source.id)), source.text);
  f.session.dispose();
});
