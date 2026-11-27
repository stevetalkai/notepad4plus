import { useState, useSyncExternalStore } from 'react';
import { dismissLargeFileNotice, largeFileNoticeForPrimary } from './largeFileNotice.js';

export function useLargeFileNotice(session, { suppressed, onSuppress }) {
  const { activeId } = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [dismissedIds, setDismissedIds] = useState(() => new Set());
  const notice = largeFileNoticeForPrimary(session, activeId, dismissedIds, suppressed);
  return {
    notice,
    dismiss: () => setDismissedIds((previous) => dismissLargeFileNotice(previous, notice?.documentId)),
    suppress: () => { if (notice) onSuppress(); },
  };
}
