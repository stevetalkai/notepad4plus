import { captureWorkspaceFileIntent } from './workspaceFileOperationTarget.js';

async function releaseUnclaimed(session, file, previousIds, error) {
  if (!file?.id || previousIds.has(file.id) || session.entries.has(file.id)) return;
  try { await session.platform.releaseDocument(file.id); }
  catch (cleanupError) { if (error) error.cleanupError = cleanupError; else throw cleanupError; }
}

// The newly created native node may be beyond the loaded tree page. Open its
// exact ID without a tree lookup or deduplicating lossy display paths.
export async function openCreatedWorkspaceDocument({ session, workspace, root, entry, isCurrent = () => true }) {
  const current = () => !session.disposed && !session.restoring && workspace.isCurrent(root) && isCurrent();
  if (!current()) return null;
  const previousIds = new Set(session.entries.keys());
  let intent = captureWorkspaceFileIntent(session);
  let file;
  try {
    try { file = await session.platform.openWorkspaceFile({ workspaceId: root.id, nodeId: entry.id }); }
    catch (error) {
      if (!current() || !intent.isCurrent()) return { opened: false, documentId: null, errors: [error], stale: true };
      throw error;
    }
    if (!current() || !intent.isCurrent()) { await releaseUnclaimed(session, file, previousIds); return null; }
    if (!file?.id || typeof file.text !== 'string' || file.path !== entry.path || file.name !== entry.name) {
      const error = { code: 'documentChanged' };
      await releaseUnclaimed(session, file, previousIds, error);
      throw error;
    }
    const known = session.entries.get(file.id);
    if (known && known.metadata.path !== file.path) throw { code: 'documentChanged' };
    const knownBuffer = known?.buffer, expectedRevision = known?.metadata.revision ?? 0;
    intent.dispose();
    // acceptFiles installs synchronously before awaiting recent records, and
    // owns cleanup for rejected handles and model-construction failures.
    const accepting = session.acceptFiles([file]);
    const accepted = session.entries.get(file.id);
    // Synchronous publication listeners may already have selected a different
    // tab or changed this target before the new intent can be captured.
    const acceptedCurrent = !!accepted && session.activeId === file.id
      && accepted.metadata.path === file.path && accepted.metadata.name === file.name
      && accepted.metadata.version === file.version && accepted.metadata.revision === expectedRevision
      && (!known || accepted === known && accepted.buffer === knownBuffer);
    intent = captureWorkspaceFileIntent(session);
    let errors;
    try { errors = await accepting; } catch (error) { errors = [error]; }
    const opened = !!accepted && session.entries.get(file.id) === accepted;
    return { opened, documentId: opened ? file.id : null, errors,
      stale: !current() || !intent.isCurrent() || !!accepted && !acceptedCurrent };
  } finally { intent.dispose(); }
}
