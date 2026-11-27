import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../documents/documentTestSupport.js';
import { captureSavedComparison, captureClipboardComparison } from './comparisonSources.js';
import { comparisonSourcesAvailable, comparisonUsesDocument } from './documentComparison.js';

function deferred() {
  let resolve, reject;
  const promise = new Promise((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}

function disk(overrides = {}) {
  const result = setup(overrides);
  const id = result.session.add({ id: 'saved-file', name: 'saved.txt', path: '/saved.txt',
    text: '最后保存的正文', version: 'saved-version', encoding: 'utf-8' });
  const entry = result.session.entries.get(id);
  entry.buffer.setValue('点击比较时的当前正文');
  const response = { id, version: 'saved-version', encoding: 'utf-8', text: '最后保存的正文' };
  return { ...result, id, entry, response };
}

function captureState(session, id) {
  const entry = session.entries.get(id);
  return { activeId: session.activeId, entry, buffer: entry.buffer, text: entry.buffer.getValue(),
    metadata: { ...entry.metadata }, savedVersion: entry.savedVersion, savedText: entry.savedText };
}

function assertState(session, id, before) {
  const after = captureState(session, id);
  assert.deepEqual(after, before);
}

test('saved comparison reads the last accepted baseline rather than a newer disk file', async () => {
  const { session, id, entry, response } = disk();
  let writes = 0, reads = 0, diskReads = 0;
  entry.metadata.external = { kind: 'changed', version: 'newer-disk-version' };
  session.platform.readDiskDocument = async () => {
    diskReads += 1;
    return { document: { text: '外部修改后的磁盘正文', version: 'newer-disk-version' } };
  };
  session.platform.saveDocument = async () => { writes += 1; };
  session.platform.readSavedDocument = async (...args) => {
    reads += 1;
    assert.deepEqual(args, [id, 'saved-version', 'utf-8']);
    return response;
  };
  const before = captureState(session, id);
  const comparison = await captureSavedComparison(session, id);
  assert.equal(comparison.kind, 'saved');
  assert.equal(comparison.originalText, '最后保存的正文');
  assert.equal(comparison.modifiedText, '点击比较时的当前正文');
  assert.equal(comparison.originalId, null);
  assert.equal(comparison.modifiedId, id);
  assert.equal(comparison.originalName, entry.metadata.name);
  assert.equal(Object.isFrozen(comparison), true);
  assert.equal(reads, 1);
  assert.equal(diskReads, 0);
  assert.equal(writes, 0);
  assertState(session, id, before);
});

test('untitled saved comparison accepts an empty baseline and preserves mixed document endings', async () => {
  const { session, id, buffer } = setup();
  let reads = 0;
  session.platform.readSavedDocument = async () => { reads += 1; };
  buffer.setValue('混合正文');
  buffer.serializeText = () => '甲\r\n乙\r丙\n';
  const before = captureState(session, id);
  const comparison = await captureSavedComparison(session, id);
  assert.equal(comparison.originalText, '');
  assert.equal(comparison.modifiedText, '甲\r\n乙\r丙\n');
  assert.equal(reads, 0);
  assertState(session, id, before);
});

test('clipboard is read only on explicit comparison and preserves spaces and every newline', async () => {
  let reads = 0;
  const { session, id, buffer } = setup({ readClipboardText: async () => { reads += 1; return { text: ' \r\n\n\r ', columnBlockLineCount: 4 }; } });
  buffer.setValue('文档正文');
  assert.equal(reads, 0);
  const before = captureState(session, id);
  const comparison = await captureClipboardComparison(session, id);
  assert.equal(reads, 1);
  assert.equal(comparison.kind, 'clipboard');
  assert.equal(comparison.originalText, '文档正文');
  assert.equal(comparison.modifiedText, ' \r\n\n\r ');
  assert.equal(comparison.originalId, id);
  assert.equal(comparison.modifiedId, null);
  assert.equal(comparisonSourcesAvailable(session, comparison), true);
  assertState(session, id, before);
});

test('an empty clipboard reports its own error while whitespace remains comparable', async () => {
  const { session, id, platform } = setup({ readClipboardText: async () => ({ text: '' }) });
  const before = captureState(session, id);
  await assert.rejects(captureClipboardComparison(session, id), { code: 'comparisonClipboardEmpty' });
  assertState(session, id, before);
  platform.readClipboardText = async () => ({ text: '   ' });
  assert.equal((await captureClipboardComparison(session, id)).modifiedText, '   ');
});

test('clipboard and saved read failures preserve the document and release subscriptions', async () => {
  const { session, id } = disk();
  const before = captureState(session, id);
  const listeners = session.listeners.size;
  session.platform.readClipboardText = async () => { throw { code: 'clipboardRead' }; };
  session.platform.readSavedDocument = async () => { throw { code: 'documentChanged' }; };
  await assert.rejects(captureClipboardComparison(session, id), { code: 'clipboardRead' });
  await assert.rejects(captureSavedComparison(session, id), { code: 'documentChanged' });
  assert.equal(session.listeners.size, listeners);
  assertState(session, id, before);
});

test('invalid, restoring, disposed and busy sources refuse comparison before any read', async () => {
  let reads = 0;
  const { session, id, entry } = disk({
    readSavedDocument: async () => { reads += 1; }, readClipboardText: async () => { reads += 1; },
  });
  const other = session.newDocument();
  await assert.rejects(captureSavedComparison(session, id), { code: 'comparisonPrimaryChanged' });
  session.activate(id);
  session.restoring = true;
  await assert.rejects(captureClipboardComparison(session, id), { code: 'comparisonUnavailable' });
  session.restoring = false;
  entry.metadata.saving = true;
  await assert.rejects(captureSavedComparison(session, id), { code: 'documentBusy' });
  entry.metadata.saving = false;
  session.saves.set(id, Promise.resolve());
  await assert.rejects(captureClipboardComparison(session, id), { code: 'documentBusy' });
  session.saves.delete(id);
  session.diskReads.add(id);
  await assert.rejects(captureClipboardComparison(session, id), { code: 'documentBusy' });
  session.diskReads.delete(id);
  entry.buffer.isDisposed = () => true;
  await assert.rejects(captureSavedComparison(session, id), { code: 'comparisonUnavailable' });
  entry.buffer.isDisposed = () => false;
  session.dispose();
  await assert.rejects(captureSavedComparison(session, other), { code: 'comparisonPrimaryChanged' });
  assert.equal(reads, 0);
});

test('saved native replies must match the requested document, saved version and encoding', async () => {
  const { session, id, response } = disk();
  const before = captureState(session, id);
  for (const mismatch of [{ id: 'other' }, { version: 'newer-disk-version' }, { encoding: 'gbk' }]) {
    session.platform.readSavedDocument = async () => ({ ...response, ...mismatch });
    await assert.rejects(captureSavedComparison(session, id), { code: 'comparisonSourceChanged' });
    assertState(session, id, before);
  }
});

for (const source of ['saved', 'clipboard']) {
  const capture = source === 'saved' ? captureSavedComparison : captureClipboardComparison;
  const changes = {
    edit: ({ entry }) => entry.buffer.setValue('读取期间新的正文'),
    close: ({ session, id }) => session.remove(id),
    replaceModel: ({ entry }) => { entry.buffer = { getValue: () => '替换后的模型' }; },
    replaceEntry: ({ session, id, entry }) => session.entries.set(id, { ...entry }),
    switchAwayAndReturn: ({ session, id }) => { const other = session.newDocument(); session.activate(id); assert.notEqual(other, id); },
    saveAs: ({ entry }) => { entry.metadata.path = '/new-name.txt'; },
    save: ({ session, id, entry }) => { entry.metadata.saving = true; session.publish(); entry.metadata.saving = false; },
    diskRead: ({ session, id }) => session.diskReads.add(id),
    diskVersion: ({ entry }) => { entry.metadata.version = 'accepted-later-disk-version'; },
    encoding: ({ entry }) => { entry.metadata.encoding = 'gbk'; },
    savedVersion: ({ entry }) => { entry.savedVersion += 1; },
    ending: ({ session, id, entry }) => session.convertLineEnding(id, entry.metadata.eol === 'CRLF' ? 'LF' : 'CRLF'),
    restoring: ({ session }) => { session.restoring = true; },
    dispose: ({ session }) => session.dispose(),
  };
  for (const [name, change] of Object.entries(changes)) {
    test(`${source} rejects a late reply after ${name} without changing the newer source state`, async () => {
      const context = disk();
      const { session, id, response } = context;
      const pending = deferred();
      session.platform.readSavedDocument = () => pending.promise;
      session.platform.readClipboardText = () => pending.promise;
      const listeners = session.listeners.size;
      const result = capture(session, id);
      change(context);
      const remaining = session.entries.get(id);
      const afterChange = remaining ? captureState(session, id) : null;
      pending.resolve(source === 'saved' ? response : { text: '读取到的剪贴板' });
      await assert.rejects(result, { code: 'comparisonSourceChanged' });
      if (remaining) assertState(session, id, afterChange);
      else assert.equal(session.entries.has(id), false);
      assert.equal(session.listeners.size, session.disposed ? 0 : listeners);
    });
  }
}

test('untitled comparisons also reject changes occurring before their asynchronous result is delivered', async () => {
  const { session, id, buffer } = setup();
  const result = captureSavedComparison(session, id);
  buffer.setValue('异步返回前编辑');
  await assert.rejects(result, { code: 'comparisonSourceChanged' });
  assert.equal(buffer.getValue(), '异步返回前编辑');
});

test('single-document static comparisons only follow their real source document lifecycle', async () => {
  const { session, id, response } = disk({ readClipboardText: async () => ({ text: '剪贴板正文' }) });
  session.platform.readSavedDocument = async () => response;
  const saved = await captureSavedComparison(session, id);
  const clipboard = await captureClipboardComparison(session, id);
  for (const comparison of [saved, clipboard]) {
    assert.equal(comparison.sourceDocumentId, id);
    assert.equal(comparisonUsesDocument(comparison, id), true);
    assert.equal(comparisonUsesDocument(comparison, null), false);
    assert.equal(comparisonUsesDocument(comparison, 'clipboard'), false);
    assert.equal(comparisonSourcesAvailable(session, comparison), true);
  }
  session.remove(id);
  assert.equal(comparisonSourcesAvailable(session, saved), false);
  assert.equal(comparisonSourcesAvailable(session, clipboard), false);
  assert.equal(clipboard.modifiedText, '剪贴板正文');
  assert.equal(saved.originalText, '最后保存的正文');
});
