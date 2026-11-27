// Annotation records can refer to files outside the currently expanded tree page.
export async function openAnnotationDocument({ session, workspace, item, isCurrent = () => true, onActivate = () => {} }) {
  const root = item.scope === 'workspace' ? workspace.capture() : null;
  const requireCurrent = () => {
    if (session.disposed || !isCurrent()) throw { code: 'documentChanged' };
    if (item.scope === 'workspace' && (!root || root.id !== item.workspaceId || !workspace.isCurrent(root))) {
      throw { code: 'workspaceChanged' };
    }
  };
  const activate = (id) => { requireCurrent(); onActivate(id); session.activate(id); return id; };
  requireCurrent();
  if (session.restoring) throw { code: 'documentBusy' };
  const existing = item.documentId ? session.entries.get(item.documentId)
    : [...session.entries.values()].find(({ metadata }) => item.path && metadata.path === item.path);
  if (existing) {
    if ((item.path && existing.metadata.path !== item.path) || existing.buffer.isDisposed?.()) throw { code: 'documentChanged' };
    return activate(existing.metadata.id);
  }
  if (!root || !item.recordId || !item.path) throw { code: 'documentChanged' };
  const previousIds = new Set(session.entries.keys());
  const releaseUnclaimed = async (file, error) => {
    if (!file?.id || previousIds.has(file.id) || session.entries.has(file.id)) return;
    try { await session.platform.releaseDocument(file.id); }
    catch (cleanupError) { error.cleanupError = cleanupError; }
  };
  let file;
  try { file = await session.platform.openWorkspaceAnnotation({ workspaceId: root.id, recordId: item.recordId }); }
  catch (error) { requireCurrent(); throw error; }
  try {
    requireCurrent();
    if (!file?.id || file.path !== item.path) throw { code: 'documentChanged' };
  } catch (error) { await releaseUnclaimed(file, error); throw error; }
  const known = session.entries.get(file.id);
  if (known) {
    if (known.metadata.path !== file.path) throw { code: 'documentChanged' };
    return activate(file.id);
  }
  // Normal file acceptance owns rejected-handle cleanup and installs one shared model.
  onActivate(file.id);
  let accepted, model;
  const acceptance = session.acceptFiles([file], [], { onAccepted: entry => {
    accepted = entry; model = entry.buffer;
  } });
  const errors = await acceptance;
  requireCurrent();
  if (!session.entries.has(file.id)) throw errors[0] ?? { code: 'documentChanged' };
  if (session.activeId !== file.id || session.entries.get(file.id) !== accepted || accepted.buffer !== model
    || accepted.metadata.path !== file.path || accepted.metadata.version !== file.version || model.isDisposed?.()) {
    throw { code: 'documentChanged' };
  }
  return file.id;
}
