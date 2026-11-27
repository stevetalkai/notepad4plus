function currentRoot(session, workspace, root) {
  if (session.disposed) throw { code: 'documentChanged' };
  if (!root || !workspace.isCurrent(root)) throw { code: 'workspaceChanged' };
}

// A late native reply can refer to a file opened by another action in the meantime.
// Such an ID already belongs to the document session and must not be released here.
async function releaseUnclaimed(session, file, previousIds, error) {
  if (!file?.id || previousIds.has(file.id) || session.entries.has(file.id)) return;
  try { await session.platform.releaseDocument(file.id); }
  catch (cleanupError) { error.cleanupError = cleanupError; }
}

export async function openWorkspaceDocument({ session, workspace, nodeId, expectedPath }) {
  const root = workspace.capture();
  const requireCurrent = () => currentRoot(session, workspace, root);
  requireCurrent();
  if (session.restoring) throw { code: 'documentBusy' };
  const node = workspace.getNode(nodeId);
  if (!node && !expectedPath || node && expectedPath && node.path !== expectedPath) throw { code: 'workspaceChanged' };
  if (node?.isDirectory) throw { code: 'notFile', detail: node.name };
  // Restored comparison nodes may be in an unopened folder. The native node ID
  // still grants access; validate its returned path before accepting the text.
  const path = node?.path ?? expectedPath;

  const existing = [...session.entries.values()].find(({ metadata }) => metadata.path === path);
  if (existing) {
    const { id, revision, dirty } = existing.metadata;
    session.activate(id);
    if (!dirty && !session.saves.has(id) && !session.diskReads.has(id)) {
      await session.reloadDiskDocument(id, { expectedRevision: revision, requireCurrent });
      requireCurrent();
    }
    return { opened: true, errors: [] };
  }

  const previousIds = new Set(session.entries.keys());
  let file;
  try { file = await session.platform.openWorkspaceFile({ workspaceId: root.id, nodeId }); }
  catch (error) { requireCurrent(); throw error; }
  try { requireCurrent(); }
  catch (error) { await releaseUnclaimed(session, file, previousIds, error); throw error; }
  if (!file?.id || !file.path || expectedPath && file.path !== expectedPath) {
    const error = { code: 'documentChanged' };
    await releaseUnclaimed(session, file, previousIds, error);
    throw error;
  }

  const known = session.entries.get(file.id);
  if (known && known.metadata.path !== file.path) throw { code: 'documentChanged' };
  // acceptFiles owns cleanup once called: rejected handles and failed model creation
  // are already released there. It installs the model before awaiting recent files.
  const errors = await session.acceptFiles([file]);
  requireCurrent();
  return { opened: session.entries.has(file.id), errors };
}
