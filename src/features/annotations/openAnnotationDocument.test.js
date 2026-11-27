import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../documents/documentTestSupport.js';
import { normalizedModel } from '../documents/undoableModelTestSupport.js';
import { attachBufferFormatting } from '../editor/bufferFormatting.js';
import { MAX_TABS } from '../documents/DocumentSession.js';
import { openAnnotationDocument } from './openAnnotationDocument.js';

const file = { id: 'persisted', path: '/root/unexpanded/file.txt', name: 'file.txt', text: 'line 1\nline 2',
  encoding: 'utf-8', bom: true, version: 'original' };
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
function fixture(overrides = {}) {
  const calls = [];
  const state = setup({ openWorkspaceAnnotation: async request => { calls.push(request); return file; }, ...overrides });
  state.session.createBuffer = data => attachBufferFormatting(normalizedModel(data.text), data);
  let root = { id: 'root-id', path: '/root', generation: 1 };
  const workspace = { capture: () => root, isCurrent: value => value === root,
    change: () => { root = { ...root, generation: root.generation + 1 }; } };
  const item = { scope: 'workspace', workspaceId: root.id, recordId: 'opaque-record', path: file.path, documentId: null, line: 2 };
  return { ...state, workspace, item, calls,
    open: options => openAnnotationDocument({ session: state.session, workspace, item, ...options }) };
}
const code = value => error => error.code === value;

test('unexpanded annotation records open by opaque record, retain original encoding and one shared model', async () => {
  const f = fixture();
  assert.equal(await f.open(), file.id);
  assert.deepEqual(f.calls, [{ workspaceId: 'root-id', recordId: 'opaque-record' }]);
  const entry = f.session.entries.get(file.id);
  assert.equal(entry.buffer.getValue(), file.text);
  assert.equal(entry.metadata.bom, true);
  assert.equal(entry.metadata.version, file.version);
  assert.equal(entry.metadata.dirty, false);
  assert.deepEqual(f.released, []);
});

test('already open clean and dirty files are activated without disk rereading or undo replacement', async () => {
  for (const dirty of [false, true]) {
    const f = fixture({ readDiskDocument: async () => { throw Error('must not reload'); } });
    f.session.add(file); const entry = f.session.entries.get(file.id);
    if (dirty) entry.buffer.replaceUndoable('unsaved change', 'LF');
    const savedVersion = entry.savedVersion, currentVersion = entry.buffer.getAlternativeVersionId();
    f.session.activate(f.id);
    assert.equal(await f.open(), file.id);
    assert.equal(f.session.getBuffer(file.id), entry.buffer);
    assert.equal(entry.savedVersion, savedVersion);
    assert.equal(entry.buffer.getAlternativeVersionId(), currentVersion);
    assert.deepEqual(f.calls, []);
    if (dirty) { entry.buffer.undo(); assert.equal(entry.buffer.getValue(), file.text); }
  }
});

test('draft and outside-file jumps use real document IDs without creating serialized pseudo paths', async () => {
  const f = fixture();
  f.item = { documentId: f.id, scope: 'file', path: null, line: 1 };
  assert.equal(await openAnnotationDocument({ ...f, item: f.item }), f.id);
  assert.deepEqual(f.calls, []);
});

test('root change or cancelled panel rejects late reads and releases only the new handle', async () => {
  for (const change of ['root', 'cancel', 'dispose']) {
    const pending = deferred(); const f = fixture({ openWorkspaceAnnotation: () => pending.promise });
    let current = true;
    const opening = f.open({ isCurrent: () => current });
    if (change === 'root') f.workspace.change();
    if (change === 'cancel') current = false;
    if (change === 'dispose') f.session.dispose();
    pending.resolve(file);
    await assert.rejects(opening, code(change === 'root' ? 'workspaceChanged' : 'documentChanged'));
    assert.deepEqual(f.released, [file.id]);
    assert.equal(f.session.entries.has(file.id), false);
  }
});

test('concurrent open uses the existing dirty model and never releases its registered handle', async () => {
  const pending = deferred(); const f = fixture({ openWorkspaceAnnotation: () => pending.promise });
  const opening = f.open();
  f.session.add(file); const model = f.session.getBuffer(file.id); model.replaceUndoable('parallel edit', 'LF');
  f.session.activate(f.id); pending.resolve({ ...file, text: 'disk changed' });
  assert.equal(await opening, file.id);
  assert.equal(f.session.getBuffer(file.id), model);
  assert.equal(model.getValue(), 'parallel edit');
  assert.deepEqual(f.released, []);
});

test('same-ID files moved during opening cannot receive the old annotation jump', async () => {
  const pending = deferred(); const f = fixture({ openWorkspaceAnnotation: () => pending.promise });
  const opening = f.open();
  f.session.add({ ...file, path: '/elsewhere/new.txt' }); f.session.activate(f.id);
  pending.resolve(file);
  await assert.rejects(opening, code('documentChanged'));
  assert.equal(f.session.activeId, f.id);
  assert.deepEqual(f.released, []);
});

test('failed opening and normal tab-limit errors leave the original document active', async () => {
  const f = fixture({ openWorkspaceAnnotation: async () => { throw { code: 'missing', detail: file.path }; } });
  await assert.rejects(f.open(), code('missing'));
  assert.equal(f.session.activeId, f.id);
  const full = fixture();
  while (full.session.entries.size < MAX_TABS) full.session.newDocument();
  for (const { metadata } of full.session.entries.values()) metadata.pinned = true;
  const original = full.session.activeId;
  await assert.rejects(full.open(), code('tabLimit'));
  assert.equal(full.session.activeId, original);
  assert.deepEqual(full.released, [file.id]);
});

test('an active-tab change while recent-file refresh waits prevents late navigation', async () => {
  const pending = deferred();
  const f = fixture(); f.session.refreshRecent = () => pending.promise;
  const opening = f.open();
  await new Promise(done => setImmediate(done));
  f.session.activate(f.id); pending.resolve();
  await assert.rejects(opening, code('documentChanged'));
  assert.equal(f.session.activeId, f.id);
});

test('Save As during post-install recent refresh cannot apply the original record to the new path', async () => {
  const pending = deferred();
  const f = fixture({ saveDocument: async request => ({ ...file, id: request.id, path: '/root/new.txt', name: 'new.txt' }) });
  let reads = 0;
  f.session.refreshRecent = () => ++reads === 1 ? pending.promise : Promise.resolve();
  const opening = f.open();
  await new Promise(done => setImmediate(done));
  const model = f.session.getBuffer(file.id);
  assert.equal(await f.session.save(file.id, { saveAs: true }), true);
  pending.resolve();
  await assert.rejects(opening, code('documentChanged'));
  assert.equal(f.session.getBuffer(file.id), model);
  assert.equal(f.session.entries.get(file.id).metadata.path, '/root/new.txt');
  assert.deepEqual(f.released, []);
});
