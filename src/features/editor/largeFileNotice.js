import { isLargeModel } from './performance.js';

export function largeFileNoticeForPrimary(session, activeId, dismissedIds, suppressed) {
  if (session.disposed || !activeId || activeId !== session.activeId || suppressed === true || dismissedIds.has(activeId)) return null;
  const entry = session.entries.get(activeId);
  if (!entry || !isLargeModel(entry.buffer)) return null;
  return { documentId: activeId, name: entry.metadata.name };
}

export function dismissLargeFileNotice(dismissedIds, documentId) {
  if (!documentId || dismissedIds.has(documentId)) return dismissedIds;
  return new Set([...dismissedIds, documentId]);
}
