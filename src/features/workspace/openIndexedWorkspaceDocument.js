function requireRoot(session, workspace, root) {
  if (session.disposed) throw { code: 'documentChanged' };
  if (!workspace.isCurrent(root)) throw { code: 'workspaceChanged' };
}

async function releaseUnclaimed(session, file, previousIds, error) {
  if (!file?.id || previousIds.has(file.id) || session.entries.has(file.id)) return;
  try { await session.platform.releaseDocument(file.id); }
  catch (cleanupError) { if (error) error.cleanupError = cleanupError; else throw cleanupError; }
}

// main's workspace opener activates dirty files and reloads clean files through
// the existing disk-preview checks, preserving the same editor model.
export async function openIndexedWorkspaceDocument({ session, workspace, file, fileId = file?.id,
  expectedRoot = workspace.capture(), isCancelled = () => false,
  openFile = request => session.platform.openWorkspaceIndexFile(request) }) {
  const requireCurrent = () => requireRoot(session, workspace, expectedRoot);
  requireCurrent();
  if (isCancelled()) return null;
  if (session.restoring) throw { code: 'documentBusy' };
  if (!fileId) throw { code: 'workspaceNodeUnavailable' };
  const findPath = (path) => path && [...session.entries.values()].find((entry) => entry.metadata.path === path);
  const openExisting = async (entry) => {
    const { id, revision, path, dirty } = entry.metadata;
    let buffer = entry.buffer;
    session.activate(id);
    if (!dirty && !session.saves.has(id) && !session.diskReads.has(id)) {
      const requireTarget = () => {
        requireCurrent();
        if (isCancelled() || session.entries.get(id) !== entry || entry.buffer !== buffer
          || entry.metadata.path !== path) throw { code: 'documentChanged' };
      };
      try { await session.reloadDiskDocument(id, { expectedRevision: revision, requireCurrent: requireTarget }); }
      catch (error) { if (isCancelled()) return null; throw error; }
      buffer = entry.buffer;
      requireTarget();
    }
    return { opened: true, errors: [] };
  };
  const existing = findPath(file?.path);
  if (existing) return openExisting(existing);
  const previousIds = new Set(session.entries.keys());
  let loaded;
  try { loaded = await openFile({ workspaceId: expectedRoot.id, fileId }); }
  catch (error) { if (isCancelled()) return null; requireCurrent(); throw error; }
  try { requireCurrent(); }
  catch (error) { await releaseUnclaimed(session, loaded, previousIds, error); throw error; }
  if (isCancelled()) { await releaseUnclaimed(session, loaded, previousIds); return null; }
  if (!loaded?.id || !loaded.path || (file?.path && loaded.path !== file.path)) {
    const error = { code: 'documentChanged' };
    await releaseUnclaimed(session, loaded, previousIds, error);
    throw error;
  }
  const known = session.entries.get(loaded.id);
  if (known && known.metadata.path !== loaded.path) throw { code: 'documentChanged' };
  const samePath = findPath(loaded.path);
  if (samePath) {
    await releaseUnclaimed(session, loaded, previousIds);
    requireCurrent();
    if (isCancelled()) return null;
    if (session.entries.get(samePath.metadata.id) !== samePath || samePath.metadata.path !== loaded.path) throw { code: 'documentChanged' };
    return openExisting(samePath);
  }
  // Capture the installed model before recent-file bookkeeping, even if a
  // full tab bar first waits for annotation persistence and an automatic close.
  let entry, target;
  const accepting = session.acceptFiles([loaded], [], { onAccepted: installed => {
    entry = installed;
    target = { entry, buffer: entry.buffer, path: entry.metadata.path,
      version: entry.metadata.version, revision: entry.metadata.revision, activeId: session.activeId };
  } });
  const errors = await accepting;
  requireCurrent();
  if (isCancelled()) return null;
  if (target && (session.entries.get(loaded.id) !== target.entry || entry.buffer !== target.buffer
    || entry.metadata.path !== target.path || entry.metadata.version !== target.version
    || entry.metadata.revision !== target.revision || session.activeId !== target.activeId)) throw { code: 'documentChanged' };
  return { opened: !!target && session.entries.get(loaded.id) === target.entry, errors };
}
