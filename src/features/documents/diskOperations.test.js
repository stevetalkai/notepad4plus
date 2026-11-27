import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './documentTestSupport.js';
import { ExternalMonitor } from './ExternalMonitor.js';
import { handleDiskAction } from './diskActions.js';

const file = { id: 'disk', name: 'file.txt', path: '/file.txt', text: '磁盘原文', encoding: 'utf-8', bom: false, version: 'old' };
const loaded = { ...file, text: '磁盘新文\n第二行', version: 'new' };
const status = (kind = 'changed', version = 'new') => ({ id: 'disk', kind, version, readOnly: false, detail: null });
function diskSetup(overrides = {}) {
  const calls = [];
  const result = setup({
    inspectDiskDocuments: async (documents) => { calls.push(['inspect', documents]); return [status()]; },
    readDiskDocument: async (id) => { calls.push(['read', id]); return { ticket: 'ticket', document: loaded }; },
    acceptDiskDocument: async (id, ticket) => { calls.push(['accept', id, ticket]); return { ...loaded, text: '' }; },
    ...overrides,
  });
  result.session.add(file);
  return { ...result, calls, diskBuffer: result.session.getBuffer('disk'), monitor: new ExternalMonitor(result.session) };
}

test('clean documents automatically reload without changing focus, and the accepted disk version becomes the save base', async () => {
  const { session, id, monitor, diskBuffer, calls } = diskSetup();
  session.activate(id);
  await monitor.check();
  assert.equal(session.activeId, id);
  assert.equal(diskBuffer.getValue(), loaded.text);
  const document = session.entries.get('disk').metadata;
  assert.equal(document.version, 'new'); assert.equal(document.dirty, false); assert.equal(document.external, null);
  assert.deepEqual(calls.at(-1), ['accept', 'disk', 'ticket']);
});

test('modified documents receive a warning; ignoring hides that version but a later version warns again', async () => {
  const { session, monitor, diskBuffer, calls, platform } = diskSetup();
  diskBuffer.setValue('本地编辑');
  await monitor.check();
  assert.equal(diskBuffer.getValue(), '本地编辑');
  assert.equal(session.entries.get('disk').metadata.version, 'old');
  assert.equal(session.entries.get('disk').metadata.external.kind, 'changed');
  assert.equal(calls.filter(([kind]) => kind !== 'inspect').length, 0);
  session.ignoreDiskChange('disk');
  await monitor.check(); assert.equal(session.entries.get('disk').metadata.external, null);
  platform.inspectDiskDocuments = async () => [status('changed', 'newer')];
  await monitor.check(); assert.equal(session.entries.get('disk').metadata.external.version, 'newer');
});

test('deleted files keep clean editor text; restoration clears the ignored missing state and a new deletion warns', async () => {
  const { session, monitor, diskBuffer, platform } = diskSetup({ inspectDiskDocuments: async () => [status('missing', null)] });
  await monitor.check();
  assert.equal(diskBuffer.getValue(), file.text); assert.equal(session.entries.get('disk').metadata.external.kind, 'missing');
  session.ignoreDiskChange('disk');
  platform.inspectDiskDocuments = async () => [status('unchanged', 'old')];
  await monitor.check();
  platform.inspectDiskDocuments = async () => [status('missing', null)];
  await monitor.check(); assert.equal(session.entries.get('disk').metadata.external.kind, 'missing');
});

test('late polling results cannot warn about or reload a file that was saved, closed or saved as another path', async () => {
  for (const mutation of ['save', 'remove', 'save-as']) {
    let finish;
    const { session, monitor, calls } = diskSetup({ inspectDiskDocuments: () => new Promise((resolve) => { finish = resolve; }) });
    const checking = monitor.check();
    if (mutation === 'save') session.entries.get('disk').metadata.version = 'saved-now';
    if (mutation === 'remove') session.remove('disk');
    if (mutation === 'save-as') session.entries.get('disk').metadata.path = '/other.txt';
    finish([status()]); await checking;
    assert.equal(calls.filter(([kind]) => kind === 'read').length, 0);
    assert.equal(session.entries.get('disk')?.metadata.external ?? null, null);
  }
});

test('editing while an automatic read is pending preserves new text and refuses acceptance', async () => {
  let finish;
  const { session, monitor, diskBuffer, calls } = diskSetup({ readDiskDocument: () => new Promise((resolve) => { finish = resolve; }) });
  const checking = monitor.check(); await Promise.resolve();
  diskBuffer.setValue('读取时的新输入');
  finish({ ticket: 'ticket', document: loaded }); await checking;
  assert.equal(diskBuffer.getValue(), '读取时的新输入');
  assert.equal(session.entries.get('disk').metadata.version, 'old');
  assert.equal(session.entries.get('disk').metadata.external.kind, 'changed');
  assert.equal(calls.some(([kind]) => kind === 'accept'), false);
});

test('editing during native acceptance preserves text and exposes the unresolved disk change', async () => {
  const { session, monitor, diskBuffer } = diskSetup({ acceptDiskDocument: async () => {
    diskBuffer.setValue('确认期间的新输入'); return { ...loaded, text: '' };
  } });
  await monitor.check();
  assert.equal(diskBuffer.getValue(), '确认期间的新输入');
  assert.equal(session.entries.get('disk').metadata.version, 'old');
  assert.equal(session.entries.get('disk').metadata.external.version, 'new');
});

test('comparison cancellation and reload confirmation cancellation never accept or replace contents', async () => {
  const { session, diskBuffer, calls } = diskSetup(); diskBuffer.setValue('保留修改');
  await handleDiskAction(session, 'compare-disk', 'disk', async (dialog) => {
    assert.equal(dialog.preview.currentText, '保留修改'); return 'cancel';
  });
  await handleDiskAction(session, 'reload-disk', 'disk', async (dialog) => { assert.equal(dialog.type, 'confirm'); return 'cancel'; });
  assert.equal(diskBuffer.getValue(), '保留修改'); assert.equal(calls.some(([kind]) => kind === 'accept'), false);
});

test('reloading from comparison asks before replacing dirty text, binds to the original tab and becomes clean after acceptance', async () => {
  const { session, id, diskBuffer, calls } = diskSetup(); diskBuffer.setValue('本地修改');
  const dialogs = [];
  await handleDiskAction(session, 'compare-disk', 'disk', async (dialog) => {
    dialogs.push(dialog.type); session.activate(id);
    return dialog.type === 'disk-comparison' ? 'reload' : 'ok';
  });
  assert.deepEqual(dialogs, ['disk-comparison', 'confirm']);
  assert.equal(diskBuffer.getValue(), loaded.text); assert.equal(session.activeId, id);
  assert.equal(session.entries.get('disk').metadata.dirty, false);
  assert.deepEqual(calls.at(-1), ['accept', 'disk', 'ticket']);
});

test('new edits or Save As during a reload confirmation reject the earlier decision', async () => {
  for (const mutation of ['text', 'path']) {
    const { session, diskBuffer, calls } = diskSetup(); diskBuffer.setValue('本地修改');
    await assert.rejects(handleDiskAction(session, 'reload-disk', 'disk', async () => {
      if (mutation === 'text') diskBuffer.setValue('确认时又修改');
      else session.entries.get('disk').metadata.path = '/different.txt';
      return 'ok';
    }), (error) => error.code === 'documentChanged');
    assert.equal(calls.length, 0);
  }
});

test('disk changes after comparison cause a rejected acceptance without replacing local text or saved metadata', async () => {
  const { session, diskBuffer } = diskSetup({ acceptDiskDocument: async () => { throw { code: 'diskChangedAgain' }; } });
  diskBuffer.setValue('保留本地修改');
  await assert.rejects(handleDiskAction(session, 'compare-disk', 'disk', async (dialog) => dialog.type === 'disk-comparison' ? 'reload' : 'ok'),
    (error) => error.code === 'diskChangedAgain');
  assert.equal(diskBuffer.getValue(), '保留本地修改'); assert.equal(session.entries.get('disk').metadata.version, 'old');
});

test('failed automatic decoding warns once per disk version; unchanged polling and readonly metadata do not modify editor text', async () => {
  let reads = 0;
  const { session, monitor, diskBuffer, platform } = diskSetup({ readDiskDocument: async () => { reads += 1; throw { code: 'encoding' }; } });
  await monitor.check(); await monitor.check();
  assert.equal(reads, 1); assert.equal(session.entries.get('disk').metadata.external.kind, 'unreadable');
  platform.inspectDiskDocuments = async () => [{ ...status('unchanged', 'old'), readOnly: true }];
  await monitor.check();
  assert.equal(session.entries.get('disk').metadata.external, null);
  assert.equal(session.entries.get('disk').metadata.readOnly, true);
  assert.equal(diskBuffer.getValue(), file.text);
});

test('paused or disposed monitoring does no work; overlapping checks share no extra disk reads and errors can recover', async () => {
  let finish;
  const { session, monitor, calls, platform } = diskSetup({ inspectDiskDocuments: () => new Promise((resolve) => { finish = resolve; }) });
  const checking = monitor.check(); await monitor.check();
  finish([status('unchanged', 'old')]); await checking;
  const paused = new ExternalMonitor(session, () => true); await paused.check();
  monitor.dispose(); await monitor.check();
  assert.equal(calls.length, 0);
  const recovering = new ExternalMonitor(session);
  platform.inspectDiskDocuments = async () => { throw new Error('暂不可读'); };
  await recovering.check(); assert.equal(session.getSnapshot().monitorWarning, '暂不可读');
  platform.inspectDiskDocuments = async () => [status('unchanged', 'old')];
  await recovering.check(); assert.equal(session.getSnapshot().monitorWarning, null);
});
