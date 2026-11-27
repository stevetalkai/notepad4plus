import { documentText } from '../documents/formatOperations.js';

function sourceEntry(session, id) {
  if (!session || session.disposed || session.restoring) return null;
  const entry = session.entries.get(id);
  return entry?.buffer && !entry.buffer.isDisposed?.() && typeof entry.buffer.getValue === 'function' ? entry : null;
}

export function captureDocumentComparison(session, primaryId, otherId, { anyGroup = false } = {}) {
  if (!anyGroup && primaryId !== session?.activeId) throw { code: 'comparisonPrimaryChanged' };
  const original = sourceEntry(session, primaryId);
  const modified = sourceEntry(session, otherId);
  if (!original || !modified) throw { code: 'comparisonUnavailable' };
  if (primaryId === otherId) throw { code: 'comparisonSameDocument' };
  return Object.freeze({
    originalId: primaryId, modifiedId: otherId,
    originalName: original.metadata.name, modifiedName: modified.metadata.name,
    originalText: documentText(original), modifiedText: documentText(modified),
  });
}

export function comparisonUsesDocument(comparison, id) {
  return !!comparison && !!id && (comparison.sourceDocumentId === id
    || comparison.originalId === id || comparison.modifiedId === id);
}

export function comparisonSourcesAvailable(session, comparison) {
  if (!comparison) return false;
  if (comparison.kind === 'workspace') return true;
  const ids = [comparison.sourceDocumentId, comparison.originalId, comparison.modifiedId].filter(Boolean);
  return ids.length > 0 && ids.every((id) => !!sourceEntry(session, id));
}
