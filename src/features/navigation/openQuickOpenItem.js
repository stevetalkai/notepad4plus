function requireSession(session) {
  if (session.disposed) throw { code: 'documentChanged' };
  if (session.restoring) throw { code: 'documentBusy' };
}

function capture(entry, session) {
  return { entry, buffer: entry.buffer, id: entry.metadata.id, path: entry.metadata.path,
    version: entry.metadata.version, revision: entry.metadata.revision, activeId: session.activeId };
}

function isCurrentTarget(session, target) {
  const entry = session.entries.get(target.id);
  return !session.disposed && !session.restoring && entry === target.entry
    && entry.buffer === target.buffer && !entry.buffer.isDisposed?.()
    && entry.metadata.path === target.path && entry.metadata.version === target.version
    && entry.metadata.revision === target.revision && session.activeId === target.activeId;
}

async function releaseUnclaimed(session, file, previousIds, error) {
  if (!file?.id || previousIds.has(file.id) || session.entries.has(file.id)) return;
  try { await session.platform.releaseDocument(file.id); }
  catch (cleanupError) {
    if (error) error.cleanupError = cleanupError;
    else throw cleanupError;
  }
}

// The dialog closes immediately after choosing an item. Its normal disposal is
// independent of this request; only an explicit newer intent cancels the read.
export async function openQuickOpenItem({ session, item, isCancelled = () => false, onOpened = () => {} }) {
  requireSession(session);
  if (isCancelled()) return null;
  const cancelled = () => session.disposed || isCancelled();
  const activate = (entry) => {
    requireSession(session);
    if (cancelled()) return null;
    if (session.entries.get(entry.metadata.id) !== entry || entry.buffer.isDisposed?.()) throw { code: 'documentChanged' };
    const target = capture(entry, session);
    target.activeId = target.id;
    session.activate(target.id);
    if (!isCurrentTarget(session, target)) return null;
    if (cancelled()) return null;
    onOpened(target.id);
    return { opened: true, id: target.id, errors: [] };
  };
  if (item?.type === 'open') {
    const entry = session.entries.get(item.id);
    if (!entry) throw { code: 'documentChanged' };
    return activate(entry);
  }
  if (item?.type !== 'recent' || !item.id) throw { code: 'documentChanged' };
  const recent = session.recent.find((record) => record.id === item.id);
  if (!recent) throw { code: 'missingDocument' };
  if (recent.path !== item.path) throw { code: 'documentChanged' };
  // Preserve the current identity convention. Native lossless path identity is
  // a separate Linux release requirement; display paths are not generalized here.
  const findPath = (path) => path && [...session.entries.values()].find((entry) => entry.metadata.path === path);
  const alreadyOpen = findPath(recent.path);
  if (alreadyOpen) return activate(alreadyOpen);
  const previousIds = new Set(session.entries.keys());
  let file;
  try { file = await session.platform.openRecentDocument(recent.id); }
  catch (error) {
    if (cancelled()) return null;
    requireSession(session);
    throw error;
  }
  if (cancelled()) { await releaseUnclaimed(session, file, previousIds); return null; }
  try {
    requireSession(session);
    if (!file?.id || !file.path || file.path !== recent.path) throw { code: 'documentChanged' };
  } catch (error) { await releaseUnclaimed(session, file, previousIds, error); throw error; }
  const known = session.entries.get(file.id);
  if (known && known.metadata.path !== file.path) throw { code: 'documentChanged' };
  const existing = known ?? findPath(file.path);
  if (existing) {
    const target = capture(existing, session);
    await releaseUnclaimed(session, file, previousIds);
    if (cancelled()) return null;
    if (!isCurrentTarget(session, target)) return null;
    return activate(existing);
  }
  // Capture installation, including when it waits for an automatic tab close.
  let target;
  const accepting = session.acceptFiles([file], [], { onAccepted: entry => {
    target = capture(entry, session);
    target.activeId = target.id;
  } });
  const errors = await accepting;
  if (cancelled()) return null;
  if (!target) return { opened: false, errors };
  // Editing the installed model or navigating while bookkeeping waits is a
  // normal interaction: keep that state and suppress this stale focus request.
  if (!isCurrentTarget(session, target)) return null;
  onOpened(target.id);
  return { opened: true, id: target.id, errors };
}
