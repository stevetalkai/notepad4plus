import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptBatchHistory, acceptBatchHistoryPreview, shortHistoryQuery,
  historyErrors, restorableHistory } from './batchHistoryState.js';

const root = { id: 'workspace-a' };
function file(overrides = {}) {
  return { id: 'opaque-file', relativePath: 'folder/one.txt', state: 'written', matchCount: 4,
    restoredAtMillis: null, error: null, ...overrides };
}
function run(overrides = {}) {
  return { id: 'opaque-run', query: 'needle', createdAtMillis: 1000, finishedAtMillis: 1100,
    expiresAtMillis: 7000, plannedFileCount: 1, totalMatches: 4, modifiedCount: 1,
    restorableFiles: 1, cancelled: false, finished: true, active: false, error: null,
    files: [file()], ...overrides };
}
function dto(runs = [run()], overrides = {}) {
  return { workspaceId: root.id, runs, warnings: [], prunedRuns: 0, ...overrides };
}

test('script history retains its actual name and summary while old replacement history stays readable', () => {
  const summary = { totalFiles: 3, transformedCount: 1, analyzedCount: 1, noChangeCount: 0,
    errorCount: 1, skippedCount: 0, elapsedSeconds: 0.4 };
  const script = run({ operationKind: 'batchScript', query: '', totalMatches: 0,
    batch: { scriptId: 'draft', scriptName: 'Format files', summary, source: 'private code' },
    files: [file({ matchCount: 0 })] });
  const accepted = acceptBatchHistory(dto([script, run({ id: 'legacy' })]), root);
  assert.equal(accepted.runs[0].operationKind, 'batchScript');
  assert.equal(accepted.runs[0].batch.scriptName, 'Format files');
  assert.deepEqual(accepted.runs[0].batch.summary, summary);
  assert.equal(JSON.stringify(accepted).includes('private code'), false);
  assert.ok(Object.isFrozen(accepted.runs[0].batch.summary));
  assert.equal(accepted.runs[1].operationKind, 'workspaceReplace');
  assert.equal(accepted.runs[1].batch, null);
});

test('script history rejects absent names, impossible counts and mismatched operation metadata', () => {
  const batch = { scriptId: 'draft', scriptName: 'Format files', summary: { totalFiles: 1,
    transformedCount: 1, analyzedCount: 0, noChangeCount: 0, errorCount: 0, skippedCount: 0, elapsedSeconds: 1 } };
  for (const metadata of [{ operationKind: 'unknown' }, { operationKind: 'workspaceReplace', batch },
    { operationKind: 'batchScript', batch: null },
    { operationKind: 'batchScript', batch: { ...batch, scriptName: '' } },
    { operationKind: 'batchScript', batch: { ...batch, summary: { ...batch.summary, errorCount: 1 } } },
    { operationKind: 'batchScript', batch: { ...batch, summary: { ...batch.summary, totalFiles: 0 } } }]) {
    assert.equal(acceptBatchHistory(dto([run(metadata)]), root), null);
  }
});

test('History accepts the four native restore states without changing their meaning', () => {
  for (const state of ['restoring', 'restored', 'restoreFailed', 'restoreUncertain']) {
    const accepted = acceptBatchHistory(dto([run({ files: [file({ state,
      restoredAtMillis: state === 'restored' ? 1200 : null,
      error: state.startsWith('restoreF') || state === 'restoreUncertain'
        ? { code: 'workspaceReplaceUncertain', detail: 'native internal failure' } : null })] })]), root);
    assert.equal(accepted.runs[0].files[0].state, state);
    assert.equal(accepted.runs[0].files[0].restoredAtMillis, state === 'restored' ? 1200 : null);
    assert.ok(Object.isFrozen(accepted.runs)); assert.ok(Object.isFrozen(accepted.runs[0]));
    assert.ok(Object.isFrozen(accepted.runs[0].files)); assert.ok(Object.isFrozen(accepted.runs[0].files[0]));
  }
});

test('History drops native paths, node identities, digests, replacement bodies and English error detail', () => {
  const internal = { rootNativePath: '/private/root', originalNode: { identity: 'secret' },
    backupNode: '/private/backup', rawSha256: 'raw hash', newSha256: 'new hash', replacement: 'secret template' };
  const accepted = acceptBatchHistory(dto([run({ ...internal,
    error: { code: 'workspaceReplaceInterrupted', detail: 'English diagnostic must not be shown' },
    files: [file({ ...internal, error: { code: 'io', detail: 'Permission denied at private path' } })] })], {
    warnings: [{ code: 'workspaceReplaceBackupCorrupt', detail: 'corrupt private manifest' }], ...internal }), root);
  assert.deepEqual(accepted.runs[0].error, { code: 'workspaceReplaceInterrupted' });
  assert.deepEqual(accepted.runs[0].files[0].error, { code: 'io' });
  assert.deepEqual(accepted.warnings, [{ code: 'workspaceReplaceBackupCorrupt' }]);
  const serialized = JSON.stringify(accepted);
  for (const hidden of [...Object.keys(internal), 'English diagnostic', 'Permission denied', 'private manifest']) {
    assert.equal(serialized.includes(hidden), false, hidden);
  }
  assert.deepEqual(historyErrors(accepted.runs[0]), [
    { code: 'workspaceReplaceInterrupted' }, { code: 'io', name: 'folder/one.txt' }]);
});

test('Duplicate run or file IDs are rejected while file IDs remain scoped to their run', () => {
  assert.equal(acceptBatchHistory(dto([run(), run()]), root), null);
  assert.equal(acceptBatchHistory(dto([run({ plannedFileCount: 2, files: [file(), file()] })]), root), null);
  const accepted = acceptBatchHistory(dto([run(), run({ id: 'another-run' })]), root);
  assert.equal(accepted.runs.length, 2);
  assert.equal(accepted.runs[0].files[0].id, accepted.runs[1].files[0].id);
});

test('Invalid dates and reversed created, finished or expiry ranges never reach date formatting', () => {
  for (const createdAtMillis of [-1, 1.5, NaN, Infinity, 8_640_000_000_000_001]) {
    assert.equal(acceptBatchHistory(dto([run({ createdAtMillis })]), root), null);
  }
  for (const overrides of [
    { finishedAtMillis: 999 }, { expiresAtMillis: 999 },
    { finishedAtMillis: 8_640_000_000_000_001 }, { expiresAtMillis: Infinity },
    { files: [file({ restoredAtMillis: -1 })] },
  ]) assert.equal(acceptBatchHistory(dto([run(overrides)]), root), null);
});

test('Wrong roots, impossible counts, unknown states and malformed warnings are rejected', () => {
  assert.equal(acceptBatchHistory(dto(), null), null);
  assert.equal(acceptBatchHistory(dto([], { workspaceId: 'another-root' }), root), null);
  for (const overrides of [{ modifiedCount: 2 }, { restorableFiles: 2 }, { totalMatches: -1 },
    { plannedFileCount: 0 }, { files: [file({ state: 'completedMaybe' })] }, { error: { detail: 'English only' } }]) {
    assert.equal(acceptBatchHistory(dto([run(overrides)]), root), null);
  }
  for (const warnings of [[null], [{}], [{ code: '' }]]) {
    assert.equal(acceptBatchHistory(dto([], { warnings }), root), null);
  }
});

test('A comparison must match workspace, run and file before exposing only display content', () => {
  const selected = run(), selectedFile = selected.files[0];
  const preview = { workspaceId: root.id, runId: selected.id, fileId: selectedFile.id,
    name: 'one.txt', relativePath: 'folder/one.txt', backupText: 'original', currentText: 'later edit',
    rootNativePath: 'private root', rawSha256: 'private digest', node: { identity: 'private' } };
  assert.deepEqual(acceptBatchHistoryPreview(preview, root, selected, selectedFile), {
    name: 'one.txt', relativePath: 'folder/one.txt', backupText: 'original', currentText: 'later edit' });
  for (const bad of [{ workspaceId: 'other' }, { runId: 'other' }, { fileId: 'other' },
    { backupText: null }, { currentText: 42 }]) {
    assert.equal(acceptBatchHistoryPreview({ ...preview, ...bad }, root, selected, selectedFile), null);
  }
});

test('History query limits use 24 complete visible characters including accents, flags and family emoji', () => {
  for (const grapheme of ['e\u0301', '🧑🏽‍💻', '🇨🇳', '👨‍👩‍👧‍👦']) {
    const exact = grapheme.repeat(24);
    assert.equal(shortHistoryQuery(exact), exact);
    assert.equal(shortHistoryQuery(exact + 'a'), exact + '…');
  }
  assert.equal(shortHistoryQuery(''), '');
  assert.equal(shortHistoryQuery('short\r\nquery'), 'short\r\nquery');
});

test('Restore availability requires finished, inactive, unexpired history with an eligible file', () => {
  assert.equal(restorableHistory(run(), 2000), true);
  assert.equal(restorableHistory(run(), 7000), false);
  assert.equal(restorableHistory(null, 2000), false);
  for (const overrides of [{ finished: false }, { active: true }, { restorableFiles: 0 }]) {
    assert.equal(restorableHistory(run(overrides), 2000), false);
  }
});
