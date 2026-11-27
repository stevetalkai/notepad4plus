import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './documentTestSupport.js';
import { captureHistoryTarget, listHistory, readHistory, deleteHistory, applyHistory, handleHistoryAction } from './historyOperations.js';
import { previewText } from '../history/useFileHistory.js';

const file = { id: 'disk', path: '/file.txt', name: 'file.txt', text: 'current\n', encoding: 'gbk', version: 'saved-version' };
const snapshot = { info: { id: 'snapshot-id', encoding: 'utf-8', bom: false, createdAtMillis: 100, bytes: 9 }, text: '历史正文\r\n' };
function historySetup(overrides = {}) {
  const calls = [];
  const result = setup({
    listFileSnapshots: async (id) => { calls.push(['list', id]); return [snapshot.info]; },
    readFileSnapshot: async (id, snapshotId) => { calls.push(['read', id, snapshotId]); return snapshot; },
    deleteFileSnapshot: async (id, snapshotId) => { calls.push(['delete', id, snapshotId]); },
    saveDocument: async () => { throw new Error('history must never write the original file'); },
    ...overrides,
  });
  result.session.add(file);
  return { ...result, calls, target: captureHistoryTarget(result.session, file.id) };
}

test('history reads only native opaque ids, leaving current content and saved metadata unchanged', async () => {
  const { session, target, calls } = historySetup();
  assert.deepEqual(await listHistory(session, target), [snapshot.info]);
  const preview = await readHistory(session, target, snapshot.info.id);
  assert.equal(preview.currentText, file.text);
  assert.deepEqual(calls, [['list', file.id], ['read', file.id, snapshot.info.id]]);
  assert.equal(session.getBuffer(file.id).getValue(), file.text);
  assert.equal(session.entries.get(file.id).metadata.version, file.version);
  assert.equal(session.entries.get(file.id).metadata.dirty, false);
});


test('restoring a snapshot is free from the list and from the comparison', async () => {
  for (const path of ['restore', 'compare']) {
    const { session } = historySetup();
    const shown = [];
    await handleHistoryAction(session, file.id, async (dialog) => {
      shown.push(dialog.type);
      return dialog.type === 'file-history' ? { action: path, snapshotId: snapshot.info.id } : 'restore';
    });
    assert.equal(session.getBuffer(file.id).getValue(), snapshot.text);
    assert.deepEqual(shown, path === 'restore' ? ['file-history'] : ['file-history', 'history-comparison']);
  }
});

test('cancelled history or comparison and cancelled dirty restoration replace nothing', async () => {
  for (const choice of ['cancel', 'compare', 'restore']) {
    const { session, calls } = historySetup();
    session.getBuffer(file.id).setValue('local unsaved\n');
    const shown = [];
    await handleHistoryAction(session, file.id, async (dialog) => {
      shown.push(dialog.type);
      return dialog.type === 'file-history' && choice !== 'cancel' ? { action: choice, snapshotId: snapshot.info.id } : 'cancel';
    });
    assert.equal(session.getBuffer(file.id).getValue(), 'local unsaved\n');
    assert.equal(session.entries.get(file.id).metadata.dirty, true);
    assert.deepEqual(shown, choice === 'cancel' ? ['file-history'] : choice === 'compare' ? ['file-history', 'history-comparison'] : ['file-history', 'confirm']);
    assert.equal(calls.length, choice === 'cancel' ? 0 : 1);
  }
});

test('restoration changes the originating editor, retains disk version and encoding, and can undo to saved state', async () => {
  const { session, id: blank, calls } = historySetup();
  const entry = session.entries.get(file.id);
  const savedModel = entry.buffer.getAlternativeVersionId();
  await handleHistoryAction(session, file.id, async (dialog) => {
    if (dialog.type === 'file-history') {
      session.activate(blank);
      return { action: 'restore', snapshotId: snapshot.info.id };
    }
    throw new Error('clean restoration needs no discard prompt');
  });
  assert.equal(entry.buffer.getValue(), snapshot.text);
  assert.equal(entry.metadata.eol, 'CRLF');
  assert.equal(entry.metadata.dirty, true);
  assert.equal(entry.metadata.encoding, file.encoding);
  assert.equal(entry.metadata.version, file.version);
  assert.equal(entry.savedVersion, savedModel);
  assert.equal(session.activeId, file.id);
  assert.equal(session.getBuffer(blank).getValue(), '');
  assert.deepEqual(calls, [['read', file.id, snapshot.info.id]]);
  entry.buffer.undoTo(file.text, savedModel);
  assert.equal(entry.metadata.dirty, false);
  assert.equal(entry.metadata.eol, 'LF');
});

test('compare can restore only after explicit confirmation of unsaved text', async () => {
  const { session } = historySetup();
  session.getBuffer(file.id).setValue('unsaved');
  const shown = [];
  await handleHistoryAction(session, file.id, async (dialog) => {
    shown.push(dialog.type);
    return dialog.type === 'file-history' ? { action: 'compare', snapshotId: snapshot.info.id }
      : dialog.type === 'history-comparison' ? 'restore' : 'ok';
  });
  assert.deepEqual(shown, ['file-history', 'history-comparison', 'confirm']);
  assert.equal(session.getBuffer(file.id).getValue(), snapshot.text);
  assert.equal(session.entries.get(file.id).metadata.dirty, true);
});

test('late history reads reject new edits, Save As, changed saved version, closed or disposed documents', async () => {
  for (const mutate of [
    (session) => session.getBuffer(file.id).setValue('newer edit'),
    (session) => { session.entries.get(file.id).metadata.path = '/other.txt'; },
    (session) => { session.entries.get(file.id).metadata.version = 'newer-version'; },
    (session) => session.remove(file.id),
    (session) => session.dispose(),
  ]) {
    let resolve;
    const { session, target } = historySetup({ readFileSnapshot: () => new Promise((done) => { resolve = done; }) });
    const pending = readHistory(session, target, snapshot.info.id);
    mutate(session);
    resolve(snapshot);
    await assert.rejects(pending, (error) => error.code === 'documentChanged');
    if (session.entries.has(file.id)) assert.notEqual(session.getBuffer(file.id).getValue(), snapshot.text);
  }
});

test('new edits during discard confirmation refuse restoration and corrupt history fails before a prompt', async () => {
  const { session } = historySetup();
  session.getBuffer(file.id).setValue('unsaved');
  await assert.rejects(handleHistoryAction(session, file.id, async (dialog) => {
    if (dialog.type === 'file-history') return { action: 'restore', snapshotId: snapshot.info.id };
    session.getBuffer(file.id).setValue('newer edit');
    return 'ok';
  }), (error) => error.code === 'documentChanged');
  assert.equal(session.getBuffer(file.id).getValue(), 'newer edit');
  const failed = historySetup({ readFileSnapshot: async () => { throw { code: 'snapshotCorrupt' }; } });
  await assert.rejects(handleHistoryAction(failed.session, file.id, async () => ({ action: 'restore', snapshotId: snapshot.info.id })),
    (error) => error.code === 'snapshotCorrupt');
  assert.equal(failed.session.getBuffer(file.id).getValue(), file.text);
});

test('history requires a saved document and refuses operations during save or disk acceptance', async () => {
  const { session, id: blank, target } = historySetup();
  assert.throws(() => captureHistoryTarget(session, blank), (error) => error.code === 'fileRequired');
  for (const pending of [session.saves, session.diskReads]) {
    if (pending instanceof Map) pending.set(file.id, Promise.resolve()); else pending.add(file.id);
    assert.throws(() => captureHistoryTarget(session, file.id), (error) => error.code === 'documentBusy');
    await assert.rejects(readHistory(session, target, snapshot.info.id), (error) => error.code === 'documentBusy');
    pending.delete(file.id);
  }
});

test('deletion calls only the selected snapshot; identical restoration does not create a new dirty model', async () => {
  const { session, target, calls } = historySetup();
  await deleteHistory(session, target, snapshot.info.id);
  assert.deepEqual(calls, [['delete', file.id, snapshot.info.id]]);
  assert.equal(session.getBuffer(file.id).getValue(), file.text);
  const version = session.getBuffer(file.id).getAlternativeVersionId();
  assert.equal(applyHistory(session, { ...target, snapshot: { ...snapshot, text: file.text } }), false);
  assert.equal(session.getBuffer(file.id).getAlternativeVersionId(), version);
  assert.equal(session.entries.get(file.id).metadata.dirty, false);
});

test('history preview stops at 5000 characters without splitting emoji, while full restoration remains available', () => {
  const text = 'a'.repeat(4999) + '😀' + '尾部';
  assert.deepEqual(previewText(text), { text: 'a'.repeat(4999) + '😀', truncated: true });
  assert.deepEqual(previewText(''), { text: '', truncated: false });
  const joined = 'a'.repeat(4999) + '👨‍👩‍👧‍👦' + '尾部';
  assert.deepEqual(previewText(joined), { text: 'a'.repeat(4999) + '👨‍👩‍👧‍👦', truncated: true });
  const combining = 'a'.repeat(4999) + 'e\u0301' + '尾部';
  assert.deepEqual(previewText(combining), { text: 'a'.repeat(4999) + 'e\u0301', truncated: true });
  assert.equal(snapshot.text, '历史正文\r\n');
});

test('failed native snapshot save preserves current text, dirty marker, original path, encoding and saved version', async () => {
  const { session } = historySetup({ saveDocument: async () => { throw { code: 'snapshot' }; } });
  session.getBuffer(file.id).setValue('unsaved');
  await assert.rejects(session.save(file.id), (error) => error.code === 'snapshot');
  const entry = session.entries.get(file.id);
  assert.equal(entry.buffer.getValue(), 'unsaved');
  assert.equal(entry.metadata.dirty, true);
  assert.equal(entry.metadata.path, file.path);
  assert.equal(entry.metadata.encoding, file.encoding);
  assert.equal(entry.metadata.version, file.version);
  assert.equal(entry.metadata.saving, false);
});
