import { documentText } from '../documents/formatOperations.js';

function busy(session, id, entry) {
  return entry.metadata.saving || session.saves.has(id) || session.diskReads.has(id);
}

function captureSource(session, id) {
  if (id !== session?.activeId) throw { code: 'comparisonPrimaryChanged' };
  const entry = session?.entries.get(id);
  if (!entry || session.disposed || session.restoring || entry.buffer.isDisposed?.()) throw { code: 'comparisonUnavailable' };
  if (busy(session, id, entry)) throw { code: 'documentBusy' };
  const { metadata, buffer } = entry;
  const captured = {
    id, entry, buffer, name: metadata.name, revision: metadata.revision,
    path: metadata.path, version: metadata.version, encoding: metadata.encoding,
    savedVersion: entry.savedVersion, savedText: entry.savedText,
    ending: metadata.eol, bom: metadata.bom, text: documentText(entry),
  };
  const unchanged = () => !session.disposed && !session.restoring && session.activeId === id
    && session.entries.get(id) === entry && entry.buffer === buffer && !buffer.isDisposed?.()
    && !busy(session, id, entry) && entry.metadata.revision === captured.revision
    && entry.metadata.path === captured.path && entry.metadata.version === captured.version
    && entry.metadata.encoding === captured.encoding && entry.savedVersion === captured.savedVersion
    && entry.savedText === captured.savedText && entry.metadata.eol === captured.ending
    && entry.metadata.bom === captured.bom;
  let changed = false;
  const unsubscribe = session.subscribe(() => { if (!unchanged()) changed = true; });
  return { ...captured, unsubscribe,
    assertCurrent() { if (changed || !unchanged()) throw { code: 'comparisonSourceChanged' }; } };
}

function snapshot(source, kind, originalText, modifiedText) {
  return Object.freeze({ kind, sourceDocumentId: source.id,
    originalId: kind === 'clipboard' ? source.id : null,
    modifiedId: kind === 'saved' ? source.id : null,
    originalName: source.name, modifiedName: source.name, originalText, modifiedText });
}

export async function captureSavedComparison(session, primaryId) {
  const source = captureSource(session, primaryId);
  try {
    let savedText;
    if (source.path) {
      const file = await session.platform.readSavedDocument(primaryId, source.version, source.encoding);
      source.assertCurrent();
      if (file?.id !== primaryId || file.version !== source.version || file.encoding !== source.encoding) {
        throw { code: 'comparisonSourceChanged' };
      }
      if (typeof file.text !== 'string') throw { code: 'comparisonUnavailable' };
      savedText = file.text;
    } else {
      if (typeof source.savedText !== 'string') throw { code: 'comparisonUnavailable' };
      savedText = await Promise.resolve(source.savedText);
      source.assertCurrent();
    }
    return snapshot(source, 'saved', savedText, source.text);
  } finally { source.unsubscribe(); }
}

export async function captureClipboardComparison(session, primaryId) {
  const source = captureSource(session, primaryId);
  try {
    const clipboard = await session.platform.readClipboardText();
    source.assertCurrent();
    if (typeof clipboard?.text !== 'string') throw { code: 'clipboardRead' };
    if (clipboard.text.length === 0) throw { code: 'comparisonClipboardEmpty' };
    return snapshot(source, 'clipboard', source.text, clipboard.text);
  } finally { source.unsubscribe(); }
}
