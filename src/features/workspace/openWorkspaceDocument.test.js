import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../documents/documentTestSupport.js';
import { MAX_TABS } from '../documents/DocumentSession.js';
import { documentText } from '../documents/formatOperations.js';
import { normalizedModel } from '../documents/undoableModelTestSupport.js';
import { attachBufferFormatting } from '../editor/bufferFormatting.js';
import { openWorkspaceDocument } from './openWorkspaceDocument.js';

const source = { id: 'file-id', name: 'a.txt', path: '/root/a.txt', text: '原始正文',
  encoding: 'utf-8', version: 'original', bom: false };
const loaded = { ...source, text: '新磁盘正文\r\n第二行', version: 'changed' };
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function fixture(overrides = {}) {
  const calls = [];
  const state = setup({
    openWorkspaceFile: async (request) => { calls.push(['open', request]); return source; },
    readDiskDocument: async (id) => { calls.push(['read', id]); return { ticket: 'ticket', document: loaded }; },
    acceptDiskDocument: async (id, ticket) => { calls.push(['accept', id, ticket]); return { ...loaded, text: '' }; },
    ...overrides,
  });
  state.session.createBuffer = (file) => attachBufferFormatting(normalizedModel(file.text), file);
  let generation = 0;
  let root;
  const node = { id: 'node-id', path: source.path, name: source.name, isDirectory: false };
  const workspace = {
    capture: () => root,
    getSnapshot: () => ({ root }),
    isCurrent: (captured) => !!root && captured === root && captured.generation === generation,
    getNode: (id) => root && id === node.id ? node : null,
    replaceRoot(id = 'workspace-id') { root = { id, rootId: 'root-node', name: 'root', path: '/root', generation: ++generation }; },
    close() { root = null; generation += 1; },
  };
  workspace.replaceRoot();
  return { ...state, workspace, node, calls,
    open: () => openWorkspaceDocument({ session: state.session, workspace, nodeId: node.id }) };
}
const hasCode = (code) => (error) => error.code === code;

test('new workspace files reuse normal acceptance, metadata and original mixed line endings', async () => {
  const text = '第一行\n中文🙂\r\n第三行\r';
  const file = { ...source, text, bom: true, encoding: 'utf-8-bom' };
  const f = fixture({ openWorkspaceFile: async () => file });
  assert.deepEqual(await f.open(), { opened: true, errors: [] });
  const entry = f.session.entries.get(source.id);
  assert.equal(f.session.activeId, source.id);
  assert.equal(documentText(entry), text);
  assert.equal(entry.metadata.encoding, file.encoding);
  assert.equal(entry.metadata.bom, true);
  assert.equal(entry.metadata.version, source.version);
  assert.equal(entry.metadata.dirty, false);
  assert.equal(entry.savedVersion, entry.buffer.getAlternativeVersionId());
  assert.deepEqual(f.released, []);
});

test('a restored comparison can open a native node before its parent directory is expanded', async () => {
  const f = fixture(); f.workspace.getNode = () => null;
  const result = await openWorkspaceDocument({ session: f.session, workspace: f.workspace, nodeId: f.node.id, expectedPath: source.path });
  assert.equal(result.opened, true); assert.equal(f.session.getBuffer(source.id).getValue(), source.text);
});

test('restored comparison paths must match both loaded nodes and native replies', async () => {
  for (const loadedNode of [false, true]) {
    const f = fixture();
    if (!loadedNode) f.workspace.getNode = () => null;
    await assert.rejects(openWorkspaceDocument({ session: f.session, workspace: f.workspace, nodeId: f.node.id,
      expectedPath: '/different/file.txt' }), hasCode(loadedNode ? 'workspaceChanged' : 'documentChanged'));
    assert.equal(f.session.entries.has(source.id), false);
    assert.deepEqual(f.released, loadedNode ? [] : [source.id]);
  }
});

test('empty text is a real file, and a new file replaces only an untouched welcome model', async () => {
  const f = fixture({ openWorkspaceFile: async () => ({ ...source, text: '' }) });
  f.session.entries.get(f.id).metadata.welcome = true;
  assert.equal((await f.open()).opened, true);
  assert.equal(f.session.entries.has(f.id), false);
  assert.equal(f.session.getBuffer(source.id).getValue(), '');
  assert.equal(f.session.entries.get(source.id).metadata.dirty, false);
});

test('dirty existing text activates its original model without reading or writing and retains its undo base', async () => {
  const f = fixture();
  f.session.add(source);
  const entry = f.session.entries.get(source.id);
  const savedVersion = entry.savedVersion;
  entry.buffer.replaceUndoable('未保存编辑', 'LF');
  const editVersion = entry.buffer.getAlternativeVersionId();
  f.session.activate(f.id);
  assert.deepEqual(await f.open(), { opened: true, errors: [] });
  assert.equal(f.session.getBuffer(source.id), entry.buffer);
  assert.equal(entry.buffer.getValue(), '未保存编辑');
  assert.equal(entry.buffer.getAlternativeVersionId(), editVersion);
  assert.equal(entry.savedVersion, savedVersion);
  assert.equal(entry.metadata.version, source.version);
  assert.equal(f.session.activeId, source.id);
  assert.deepEqual(f.calls, []);
  assert.equal(entry.buffer.undo(), true);
  assert.equal(documentText(entry), source.text);
  assert.equal(entry.metadata.dirty, false);
});

test('existing saves and reads activate without starting another read or resetting clean content', async () => {
  for (const busy of ['save', 'read']) {
    const f = fixture(); f.session.add(source); f.session.activate(f.id);
    const entry = f.session.entries.get(source.id);
    const before = { ...entry.metadata };
    if (busy === 'save') f.session.saves.set(source.id, Promise.resolve());
    else f.session.diskReads.add(source.id);
    assert.equal((await f.open()).opened, true);
    assert.equal(f.session.activeId, source.id);
    assert.deepEqual(entry.metadata, before);
    assert.equal(entry.buffer.getValue(), source.text);
    assert.deepEqual(f.calls, []);
  }
});

test('clean existing files use disk tickets and update the existing model and saved version', async () => {
  const f = fixture(); f.session.add(source); f.session.activate(f.id);
  const entry = f.session.entries.get(source.id);
  assert.equal((await f.open()).opened, true);
  assert.deepEqual(f.calls, [['read', source.id], ['accept', source.id, 'ticket']]);
  assert.equal(f.session.getBuffer(source.id), entry.buffer);
  assert.equal(entry.buffer.getValue(), loaded.text);
  assert.equal(entry.metadata.version, loaded.version);
  assert.equal(entry.metadata.dirty, false);
  assert.equal(entry.savedVersion, entry.buffer.getAlternativeVersionId());
  assert.equal(f.session.diskReads.size, 0);
});

test('edits during clean rereading reject the old revision and preserve the new text', async () => {
  const pending = deferred();
  const f = fixture({ readDiskDocument: () => pending.promise });
  f.session.add(source);
  const entry = f.session.entries.get(source.id);
  const opening = f.open();
  entry.buffer.setValue('读取期间输入');
  pending.resolve({ ticket: 'ticket', document: loaded });
  await assert.rejects(opening, hasCode('documentChanged'));
  assert.equal(entry.buffer.getValue(), '读取期间输入');
  assert.equal(entry.metadata.version, source.version);
  assert.equal(entry.metadata.dirty, true);
  assert.deepEqual(f.calls, []);
  assert.equal(f.session.diskReads.size, 0);
});

test('model replacement during clean rereading cannot apply to the replacement with the same document ID', async () => {
  const pending = deferred();
  const f = fixture({ readDiskDocument: () => pending.promise });
  f.session.add(source);
  const opening = f.open();
  f.session.remove(source.id);
  f.session.add({ ...source, text: '新的模型正文' });
  const replacement = f.session.getBuffer(source.id);
  pending.resolve({ ticket: 'ticket', document: loaded });
  await assert.rejects(opening, hasCode('documentChanged'));
  assert.equal(replacement.getValue(), '新的模型正文');
  assert.equal(f.session.entries.get(source.id).metadata.version, source.version);
});

test('switching roots, returning to the same root ID or closing during rereading rejects the result before acceptance', async () => {
  for (const change of ['switch', 'return', 'close']) {
    const pending = deferred();
    const f = fixture({ readDiskDocument: () => pending.promise });
    f.session.add(source); const entry = f.session.entries.get(source.id);
    const opening = f.open();
    if (change === 'close') f.workspace.close();
    else { f.workspace.replaceRoot('other'); if (change === 'return') f.workspace.replaceRoot('workspace-id'); }
    f.session.activate(f.id);
    pending.resolve({ ticket: 'ticket', document: loaded });
    await assert.rejects(opening, hasCode('workspaceChanged'));
    assert.equal(f.session.activeId, f.id);
    assert.equal(entry.buffer.getValue(), source.text);
    assert.equal(entry.metadata.version, source.version);
    assert.deepEqual(f.calls, []);
    assert.equal(f.session.diskReads.size, 0);
  }
});

test('root changes while native acceptance waits preserve text and report the already accepted disk version as external', async () => {
  const pending = deferred();
  const started = deferred();
  const f = fixture({ acceptDiskDocument: () => { started.resolve(); return pending.promise; } });
  f.session.add(source); const entry = f.session.entries.get(source.id);
  const opening = f.open();
  await started.promise;
  f.workspace.replaceRoot('other'); f.session.activate(f.id);
  pending.resolve({ ...loaded, text: '' });
  await assert.rejects(opening, hasCode('workspaceChanged'));
  assert.equal(entry.buffer.getValue(), source.text);
  assert.equal(entry.metadata.version, source.version);
  assert.equal(entry.metadata.external.version, loaded.version);
  assert.equal(f.session.activeId, f.id);
  assert.equal(f.session.diskReads.size, 0);
});

test('tab changes during successful rereading are respected instead of activating the old tab again', async () => {
  const pending = deferred();
  const f = fixture({ readDiskDocument: () => pending.promise });
  f.session.add(source); const opening = f.open();
  f.session.activate(f.id);
  pending.resolve({ ticket: 'ticket', document: loaded });
  assert.equal((await opening).opened, true);
  assert.equal(f.session.activeId, f.id);
  assert.equal(f.session.getBuffer(source.id).getValue(), loaded.text);
});

test('late newly registered native files release only their own ID and leave the active model unchanged', async () => {
  for (const change of ['switch', 'return', 'close', 'dispose']) {
    const pending = deferred(); const f = fixture({ openWorkspaceFile: () => pending.promise });
    f.buffer.setValue('当前未保存正文');
    const opening = f.open();
    if (change === 'dispose') f.session.dispose();
    else if (change === 'close') f.workspace.close();
    else { f.workspace.replaceRoot('other'); if (change === 'return') f.workspace.replaceRoot('workspace-id'); }
    pending.resolve(source);
    await assert.rejects(opening, hasCode(change === 'dispose' ? 'documentChanged' : 'workspaceChanged'));
    assert.deepEqual(f.released, [source.id]);
    assert.equal(f.session.entries.has(source.id), false);
    assert.equal(f.buffer.getValue(), '当前未保存正文');
    if (change !== 'dispose') assert.equal(f.session.activeId, f.id);
  }
});

test('late replies for IDs already owned before or opened concurrently are never released', async () => {
  for (const timing of ['before', 'during']) {
    const pending = deferred(); const f = fixture({ openWorkspaceFile: () => pending.promise });
    if (timing === 'before') f.session.add({ ...source, path: '/elsewhere/a.txt' });
    const opening = f.open();
    if (timing === 'during') f.session.add(source);
    const entry = f.session.entries.get(source.id);
    entry.buffer.setValue('原标签编辑'); f.session.activate(f.id); f.workspace.close();
    pending.resolve(source);
    await assert.rejects(opening, hasCode('workspaceChanged'));
    assert.deepEqual(f.released, []);
    assert.equal(entry.buffer.getValue(), '原标签编辑');
    assert.equal(f.session.activeId, f.id);
  }
});

test('a concurrent open returning the same ID activates the existing dirty model without accepting disk content', async () => {
  const pending = deferred(); const f = fixture({ openWorkspaceFile: () => pending.promise });
  const opening = f.open();
  f.session.add(source); const entry = f.session.entries.get(source.id); entry.buffer.setValue('另一路的编辑');
  f.session.activate(f.id); pending.resolve(loaded);
  assert.equal((await opening).opened, true);
  assert.equal(f.session.getBuffer(source.id), entry.buffer);
  assert.equal(entry.buffer.getValue(), '另一路的编辑');
  assert.equal(entry.metadata.version, source.version);
  assert.deepEqual(f.released, []);
});

test('a same-ID reply cannot activate a document that moved to another path while reading', async () => {
  const pending = deferred(); const f = fixture({ openWorkspaceFile: () => pending.promise });
  const opening = f.open();
  f.session.add({ ...source, path: '/different/file.txt', text: '另存后的正文' });
  f.session.activate(f.id); pending.resolve(source);
  await assert.rejects(opening, hasCode('documentChanged'));
  assert.equal(f.session.activeId, f.id);
  assert.equal(f.session.getBuffer(source.id).getValue(), '另存后的正文');
  assert.deepEqual(f.released, []);
});

test('failed model creation releases once and preserves the untouched welcome model', async () => {
  const f = fixture(); f.session.entries.get(f.id).metadata.welcome = true;
  const before = f.session.getSnapshot();
  f.session.createBuffer = () => { throw new Error('model construction failed'); };
  await assert.rejects(f.open(), /model construction failed/);
  assert.deepEqual(f.released, [source.id]);
  assert.equal(f.session.getSnapshot(), before);
  assert.equal(f.session.getBuffer(f.id), f.buffer);
});

test('fifty protected tabs reject the new native ID and release it once', async () => {
  const f = fixture();
  for (let count = 1; count < MAX_TABS; count += 1) f.session.newDocument();
  for (const { metadata } of f.session.entries.values()) metadata.pinned = true;
  const activeId = f.session.activeId;
  assert.deepEqual(await f.open(), { opened: false, errors: [{ code: 'tabLimit', detail: source.name }] });
  assert.equal(f.session.entries.size, MAX_TABS);
  assert.equal(f.session.activeId, activeId);
  assert.deepEqual(f.released, [source.id]);
});

test('native and disk read failures preserve text and existing error codes without writing', async () => {
  for (const kind of ['native', 'disk']) {
    const failure = { code: 'encoding', detail: 'invalid input' };
    const f = fixture(kind === 'native' ? { openWorkspaceFile: async () => { throw failure; } }
      : { readDiskDocument: async () => { throw failure; } });
    if (kind === 'disk') f.session.add(source);
    await assert.rejects(f.open(), (error) => error === failure);
    assert.equal(f.session.entries.has(source.id), kind === 'disk');
    if (kind === 'disk') assert.equal(f.session.getBuffer(source.id).getValue(), source.text);
    assert.deepEqual(f.released, []);
    assert.equal(f.session.diskReads.size, 0);
  }
});

test('invalid nodes, directories, absent roots and restoration perform no native reads', async () => {
  for (const kind of ['missing', 'directory', 'root', 'restoring', 'disposed']) {
    const f = fixture();
    if (kind === 'missing') f.workspace.getNode = () => null;
    if (kind === 'directory') f.node.isDirectory = true;
    if (kind === 'root') f.workspace.close();
    if (kind === 'restoring') f.session.restoring = true;
    if (kind === 'disposed') f.session.dispose();
    const code = kind === 'directory' ? 'notFile' : kind === 'restoring' ? 'documentBusy'
      : kind === 'disposed' ? 'documentChanged' : 'workspaceChanged';
    await assert.rejects(f.open(), hasCode(code));
    assert.deepEqual(f.calls, []);
  }
});

test('malformed registered replies release a new ID but preserve a preexisting one', async () => {
  for (const known of [false, true]) {
    const f = fixture({ openWorkspaceFile: async () => ({ id: source.id, path: null }) });
    if (known) f.session.add({ ...source, path: '/different/a.txt' });
    await assert.rejects(f.open(), hasCode('documentChanged'));
    assert.deepEqual(f.released, known ? [] : [source.id]);
  }
});
