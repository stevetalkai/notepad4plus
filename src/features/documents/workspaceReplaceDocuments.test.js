import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './documentTestSupport.js';
import { captureWorkspaceReplaceDocuments, requireWorkspaceReplaceDocuments, reloadWorkspaceReplaceDocuments } from './workspaceReplaceDocuments.js';

function harness(overrides = {}) {
  const calls = [], file = { id: 'disk', path: '/root/file.txt', name: 'file.txt', text: 'old', encoding: 'utf-8', version: 'old' };
  const h = setup({
    readDiskDocument: async id => { calls.push(['read', id]); return { ticket: 'ticket', document: { ...file, text: 'new', version: 'new' } }; },
    acceptDiskDocument: async id => { calls.push(['accept', id]); return { ...file, version: 'new' }; }, ...overrides,
  });
  h.session.add(file);
  const files = [{ id: 'opaque-file', path: file.path }], captured = captureWorkspaceReplaceDocuments(h.session, files);
  const result = { writtenFiles: [{ id: 'opaque-file', documentIds: ['disk'] }] };
  return { ...h, calls, files, captured, result, file };
}

test('real read/accept reload only written registered IDs and preserve model/focus', async () => {
  const h = harness(), buffer = h.session.getBuffer('disk'); h.session.activate(h.id);
  const result = await reloadWorkspaceReplaceDocuments(h.session, h.captured, h.result);
  assert.deepEqual(result, { reloaded: ['disk'], skipped: [], errors: [] });
  assert.equal(h.session.getBuffer('disk'), buffer); assert.equal(buffer.getValue(), 'new');
  assert.equal(h.session.entries.get('disk').metadata.version, 'new'); assert.equal(h.session.activeId, h.id);
});

test('reused ID, new model, changed path or revision cannot consume an old write reload', async () => {
  for (const change of ['reuse', 'buffer', 'path', 'revision']) {
    const h = harness();
    if (change === 'reuse') { h.session.remove('disk'); h.session.add({ ...h.file, text: 'new document' }); }
    if (change === 'buffer') h.session.entries.get('disk').buffer = h.buffer;
    if (change === 'path') h.session.entries.get('disk').metadata.path = '/elsewhere.txt';
    if (change === 'revision') h.session.getBuffer('disk').setValue('edited');
    const result = await reloadWorkspaceReplaceDocuments(h.session, h.captured, h.result);
    assert.deepEqual(result.reloaded, []); assert.deepEqual(h.calls, []); assert.deepEqual(result.skipped, ['disk']);
  }
});

test('editing during native read keeps new unsaved text and prevents accepting the disk ticket', async () => {
  const h = harness();
  h.platform.readDiskDocument = async () => {
    h.session.getBuffer('disk').setValue('editing while reading');
    return { ticket: 'ticket', document: { ...h.file, text: 'new', version: 'new' } };
  };
  const result = await reloadWorkspaceReplaceDocuments(h.session, h.captured, h.result);
  assert.equal(result.errors.length, 1); assert.deepEqual(h.calls, []);
  assert.equal(h.session.getBuffer('disk').getValue(), 'editing while reading');
  assert.equal(h.session.entries.get('disk').metadata.version, 'old');
});

test('editing during acceptance keeps unsaved text, old metadata and exposes the unresolved disk change', async () => {
  const h = harness();
  h.platform.acceptDiskDocument = async () => {
    h.session.getBuffer('disk').setValue('editing while accepting'); return { ...h.file, version: 'new' };
  };
  const result = await reloadWorkspaceReplaceDocuments(h.session, h.captured, h.result);
  assert.equal(result.errors.length, 1); assert.equal(h.session.getBuffer('disk').getValue(), 'editing while accepting');
  assert.equal(h.session.entries.get('disk').metadata.version, 'old');
  assert.equal(h.session.entries.get('disk').metadata.external.version, 'new');
});

test('native IDs cannot reload unrelated or unknown documents using display paths', async () => {
  const h = harness();
  h.result.writtenFiles[0].documentIds = [h.id, 'missing'];
  const result = await reloadWorkspaceReplaceDocuments(h.session, h.captured, h.result);
  assert.deepEqual(result.reloaded, []); assert.deepEqual(h.calls, []);
  h.result.writtenFiles = [{ id: 'different-opaque-file', documentIds: ['disk'] }];
  assert.deepEqual((await reloadWorkspaceReplaceDocuments(h.session, h.captured, h.result)).reloaded, []);
});

test('new matching tabs, pending reads or dirty matched text invalidate confirmation before native execution', () => {
  for (const change of ['new-tab', 'read', 'dirty']) {
    const h = harness();
    if (change === 'new-tab') h.session.add({ ...h.file, id: 'new-tab' });
    if (change === 'read') h.session.diskReads.add('disk');
    if (change === 'dirty') h.session.getBuffer('disk').setValue('unsaved');
    assert.throws(() => requireWorkspaceReplaceDocuments(h.session, h.captured, h.files), error =>
      error.code === 'documentChanged' || error.localizationKey === 'app.workspace_replace_documents_busy'
      || error.localizationKey === 'app.workspace_replace_dirty_tabs_placeholder');
  }
});
