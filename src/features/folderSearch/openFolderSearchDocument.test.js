import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../documents/documentTestSupport.js';
import { normalizedModel } from '../documents/undoableModelTestSupport.js';
import { attachBufferFormatting } from '../editor/bufferFormatting.js';
import { documentText } from '../documents/formatOperations.js';
import { MAX_TABS } from '../documents/DocumentSession.js';
import { SplitEditors } from '../split/SplitEditors.js';
import { openFolderSearchDocument } from './openFolderSearchDocument.js';
import { deferred } from './folderSearchTestSupport.js';

const source = { id: 'matched-document', name: 'generated.txt', path: '/generated/generated.txt',
  text: '第一行\r\n中文🙂 needle\n第三行\r', encoding: 'gbk', bom: false, version: 'original' };
function fixture(overrides = {}) {
  const opens = [], reads = [], events = [];
  const f = setup({ openWorkspaceIndexFile: () => assert.fail('Search results must not use index-file IDs'),
    openWorkspaceSearchResult: async request => { opens.push(request); return source; },
    readDiskDocument: async id => { reads.push(['read', id]); return { ticket: 'ticket', document: source }; },
    acceptDiskDocument: async (id, ticket) => { reads.push(['accept', id, ticket]); return source; }, ...overrides });
  f.session.createBuffer = file => {
    const model = attachBufferFormatting(normalizedModel(file.text), file);
    model.getLineContent = line => model.getValue().split(/\r\n|\r|\n/u)[line - 1];
    model.getLineMaxColumn = line => model.getLineContent(line).length + 1;
    return model;
  };
  let root = { id: 'workspace', rootId: 'root', generation: 1 }, current = true, installed = f.buffer;
  const captured = root;
  const workspace = { capture: () => root, isCurrent: expected => expected === root && !!root };
  const split = new SplitEditors(f.session); split.connect();
  const editor = { getModel: () => installed, setModel: model => { installed = model; }, setSelection: selection => events.push(['selection', selection]),
    revealRangeInCenter: selection => events.push(['reveal', selection]), focus: () => events.push(['focus']) };
  split.onReady('primary', editor);
  const request = { workspaceId: 'workspace', searchId: 'search',
    group: { id: 'registered-file', fileName: source.name, path: source.path, relativePath: source.name },
    match: { id: 'registered-match', lineNumber: 2, startColumn: 6, endColumn: 12 },
    root: captured, isCurrent: () => current };
  const comparison = { close: () => events.push(['close-comparison']) };
  const open = extra => openFolderSearchDocument({ session: f.session, workspace, split, comparison, ...request, ...extra });
  return { ...f, opens, reads, events, workspace, split, editor, request, open,
    install: () => { installed = f.session.getBuffer(f.session.activeId); }, cancel: () => { current = false; },
    replaceRoot: () => { root = { ...root, generation: 2 }; }, closeRoot: () => { root = null; } };
}

test('new results use registered match IDs and queue UTF-16 selection until the target model is installed', async t => {
  const f = fixture(); t.after(f.split.dispose); let revealed = null;
  assert.equal(await f.open({ onReveal: (...args) => { revealed = args; } }), true);
  assert.deepEqual(f.opens, [{ workspaceId: 'workspace', searchId: 'search', matchId: 'registered-match' }]);
  assert.equal(documentText(f.session.entries.get(source.id)), source.text);
  assert.equal(f.session.entries.get(source.id).metadata.encoding, 'gbk');
  assert.equal(f.split.flushFocus(), false); assert.deepEqual(f.events, [['close-comparison']]);
  assert.equal(revealed, null); f.install(); assert.equal(f.split.flushFocus(), true);
  const selection = { startLineNumber: 2, startColumn: 6, endLineNumber: 2, endColumn: 12 };
  assert.deepEqual(f.events, [['close-comparison'], ['selection', selection], ['reveal', selection], ['focus']]);
  assert.deepEqual(revealed, [f.editor, f.session.getBuffer(source.id), selection]);
});

test('dirty existing matches keep the same document model, text and undo history without reading disk', async t => {
  const f = fixture(); t.after(f.split.dispose); f.session.add(source);
  const entry = f.session.entries.get(source.id), model = entry.buffer;
  model.pushStackElement(); model.pushEditOperations([], [{ range: model.getFullModelRange(), text: '用户编辑\n中文🙂 needle' }]); model.pushStackElement();
  const text = documentText(entry); f.session.activate(f.id);
  assert.equal(await f.open(), true); assert.equal(f.session.getBuffer(source.id), model);
  assert.equal(documentText(entry), text); assert.deepEqual(f.opens, []); assert.deepEqual(f.reads, []);
  assert.equal(model.undo(), true); assert.equal(documentText(entry), source.text);
});

test('clean existing matches reload through normal disk acceptance and retain the same buffer', async t => {
  const replacement = { ...source, text: '新第一行\n中文🙂 needle\n新第三行', version: 'new-disk-version' };
  const f = fixture({ readDiskDocument: async () => ({ ticket: 'reload', document: replacement }),
    acceptDiskDocument: async () => replacement }); t.after(f.split.dispose); f.session.add(source);
  const model = f.session.getBuffer(source.id); f.session.activate(f.id);
  assert.equal(await f.open(), true); assert.equal(f.session.getBuffer(source.id), model);
  assert.equal(documentText(f.session.entries.get(source.id)), replacement.text); assert.deepEqual(f.opens, []);
  assert.equal(f.session.entries.get(source.id).metadata.version, replacement.version);
});

test('cancelled navigation or a replaced workspace releases a late unclaimed file and never queues positioning', async t => {
  for (const race of ['cancel', 'root', 'close']) {
    const pending = deferred(), f = fixture({ openWorkspaceSearchResult: () => pending.promise }); t.after(f.split.dispose);
    const task = f.open(); if (race === 'cancel') f.cancel(); else if (race === 'root') f.replaceRoot(); else f.closeRoot();
    pending.resolve(source); assert.equal(await task, false); assert.equal(f.split.pendingNavigation, null);
    assert.equal(f.session.activeId, f.id); assert.equal(f.session.entries.has(source.id), false);
    assert.deepEqual(f.released, [source.id]); assert.deepEqual(f.events, []);
  }
});

test('cancelling after the helper queues navigation prevents selection, highlight and focus once the editor is ready', async t => {
  const f = fixture(); t.after(f.split.dispose); let highlights = 0;
  await f.open({ onReveal: () => { highlights++; } }); f.cancel(); f.install();
  assert.equal(f.split.flushFocus(), false); assert.equal(f.split.pendingNavigation, null);
  assert.equal(highlights, 0); assert.deepEqual(f.events, [['close-comparison']]);
});

test('another tab chosen after navigation is queued cannot receive a stale match selection', async t => {
  const f = fixture(); t.after(f.split.dispose); await f.open();
  f.session.activate(f.id); f.install(); assert.equal(f.split.pendingNavigation, null);
  f.split.flushFocus(); assert.equal(f.events.some(event => event[0] === 'selection'), false);
});

test('rejected document acceptance throws the first original error for UI presentation', async t => {
  const f = fixture(); t.after(f.split.dispose);
  for (let index = 1; index < MAX_TABS; index++) f.session.newDocument();
  for (const { metadata } of f.session.entries.values()) metadata.pinned = true;
  const activeId = f.session.activeId;
  await assert.rejects(f.open(), error => error.code === 'tabLimit' && error.detail === source.name);
  assert.equal(f.session.activeId, activeId); assert.deepEqual(f.released, [source.id]);
  assert.deepEqual(f.events, []); assert.equal(f.split.pendingNavigation, null);
});

test('a reply with a mismatched path or a native open failure cannot close comparison or queue positioning', async t => {
  const f = fixture({ openWorkspaceSearchResult: async () => ({ ...source, path: '/different.txt' }) }); t.after(f.split.dispose);
  await assert.rejects(f.open(), error => error.code === 'documentChanged');
  assert.deepEqual(f.released, [source.id]); assert.deepEqual(f.events, []);
  const error = { code: 'permission', detail: 'generated failure' }, failed = fixture({ openWorkspaceSearchResult: async () => { throw error; } });
  t.after(failed.split.dispose); await assert.rejects(failed.open(), value => value === error);
  assert.deepEqual(failed.events, []); assert.equal(failed.split.pendingNavigation, null);
});
