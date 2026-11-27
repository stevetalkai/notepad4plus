import { documentText } from './formatOperations.js';
import { detectLineEnding } from './lineEndings.js';
import { t } from '../../i18n/zh-Hans.js';

export function captureHistoryTarget(session, id) {
  const entry = session.entries.get(id);
  if (!entry?.metadata.path) throw { code: 'fileRequired' };
  if (session.saves.has(id) || session.diskReads.has(id)) throw { code: 'documentBusy' };
  const { name, path, revision, version } = entry.metadata;
  return { id, name, path, revision, version, entry };
}

export function requireHistoryTarget(session, target) {
  const entry = session.entries.get(target.id);
  if (session.disposed || entry !== target.entry || entry.metadata.path !== target.path
    || entry.metadata.revision !== target.revision || entry.metadata.version !== target.version) throw { code: 'documentChanged' };
  if (session.saves.has(target.id) || session.diskReads.has(target.id)) throw { code: 'documentBusy' };
  return entry;
}

export async function listHistory(session, target) {
  requireHistoryTarget(session, target);
  const items = await session.platform.listFileSnapshots(target.id);
  requireHistoryTarget(session, target);
  return items;
}

export async function readHistory(session, target, snapshotId) {
  requireHistoryTarget(session, target);
  const snapshot = await session.platform.readFileSnapshot(target.id, snapshotId);
  const entry = requireHistoryTarget(session, target);
  return { ...target, snapshot, currentText: documentText(entry) };
}

export async function deleteHistory(session, target, snapshotId) {
  requireHistoryTarget(session, target);
  await session.platform.deleteFileSnapshot(target.id, snapshotId);
  requireHistoryTarget(session, target);
}

export function applyHistory(session, preview) {
  const entry = requireHistoryTarget(session, preview);
  const text = preview.snapshot.text;
  if (text === documentText(entry)) return false;
  const ending = detectLineEnding(text);
  entry.nextLineEnding = ending;
  if (entry.buffer.replaceUndoable) entry.buffer.replaceUndoable(text, ending);
  else entry.buffer.setValue(text);
  entry.metadata.eol = ending;
  entry.buffer.documentEnding = ending;
  entry.endings.set(entry.buffer.getAlternativeVersionId(), ending);
  // Keep the current disk version/encoding and saved model version. Save remains
  // an explicit later action, with the normal external-change checks.
  session.activate(preview.id);
  session.publish();
  return true;
}

export async function handleHistoryAction(session, documentId, show) {
  const target = captureHistoryTarget(session, documentId);
  const answer = await show({ type: 'file-history', target, session });
  if (!answer || !['compare', 'restore'].includes(answer.action)) return;
  // Re-read after preview: changed/corrupt/deleted history must not be applied.
  const preview = await readHistory(session, target, answer.snapshotId);
  if (answer.action === 'compare') {
    const choice = await show({ type: 'history-comparison', preview });
    if (choice !== 'restore') return;
  }
  const entry = requireHistoryTarget(session, preview);
  if (entry.metadata.dirty) {
    const approved = await show({ type: 'confirm', title: t('app.restore_snapshot'),
      message: t('app.restore_snapshot_confirmation', { name: target.name }) });
    if (approved !== 'ok') return;
  }
  return applyHistory(session, preview);
}
