export const MAX_TABS = 100;

function closable(session, entry) {
  const { id, dirty, pinned, saving } = entry.metadata;
  return !dirty && !pinned && !saving && !session.saves.has(id) && !session.diskReads.has(id)
    && !session.autoCloseProtectedIds?.has(id) && !session.autoCloseReservedIds?.has(id);
}

// Use tab order, as main's evictOldestNonDirtyDocument does. Never discard a
// changed/fixed tab, and finish annotation persistence before releasing a file.
export async function makeTabRoom(session) {
  while (session.entries.size >= MAX_TABS) {
    if (session.disposed) throw { code: 'documentChanged' };
    if (session.automaticTabClose) {
      await session.automaticTabClose;
      continue;
    }
    const candidate = [...session.entries.values()].find(entry => closable(session, entry));
    if (!candidate) throw { code: 'tabLimit' };
    const closing = session.close(candidate.metadata.id, async () => 'cancel',
      () => session.flushBeforeAutomaticClose?.(), () => closable(session, candidate));
    session.automaticTabClose = closing;
    try { await closing; }
    finally { if (session.automaticTabClose === closing) session.automaticTabClose = null; }
  }
}
