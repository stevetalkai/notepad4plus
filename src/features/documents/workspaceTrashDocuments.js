export function captureTrashDocuments(session) {
  return new Map([...session.entries].map(([id, entry]) => [id, { entry, buffer: entry.buffer,
    path: entry.metadata.path, name: entry.metadata.name, version: entry.metadata.version,
    revision: entry.metadata.revision, dirty: entry.metadata.dirty, pinned: entry.metadata.pinned }]));
}

// Membership is supplied by native IDs, never inferred from display paths.
export function validateTrashPlan(session, plan, captured) {
  const ids = plan.affectedDocumentIds;
  if (!Array.isArray(ids) || !Array.isArray(plan.documents) || new Set(ids).size !== ids.length
    || plan.documents.length !== ids.length || new Set(plan.documents.map(document => document.id)).size !== ids.length
    || plan.documents.some(document => !ids.includes(document.id))) throw { code: 'workspaceTrashOpenDocuments' };
  const affected = new Set(ids);
  const ordered = [...captured.keys()].filter(id => affected.has(id));
  assertTrashDocuments(session, captured, ordered);
  if (ordered.length !== ids.length) throw { code: 'workspaceTrashOpenDocuments' };
  for (const document of plan.documents) {
    const target = captured.get(document.id);
    if (document.path !== target.path || document.name !== target.name || document.version !== target.version) {
      throw { code: 'documentChanged' };
    }
  }
  return ordered;
}

export function assertTrashDocuments(session, captured, ids, closed = new Set()) {
  if (session.disposed || session.restoring) throw { code: 'documentBusy' };
  // Retain the state at invocation: an already-running automatic save must not
  // turn a refused dirty deletion into an accepted deletion.
  for (const id of ids) if (captured.get(id).dirty) throw { code: 'workspaceTrashDirty', detail: captured.get(id).name };
  for (const id of ids) if (captured.get(id).pinned) throw { code: 'workspaceTrashPinned', detail: captured.get(id).name };
  for (const id of ids) if (!closed.has(id) && session.entries.get(id)?.metadata.dirty) {
    throw { code: 'workspaceTrashDirty', detail: session.entries.get(id).metadata.name };
  }
  for (const id of ids) if (!closed.has(id) && session.entries.get(id)?.metadata.pinned) {
    throw { code: 'workspaceTrashPinned', detail: session.entries.get(id).metadata.name };
  }
  for (const id of ids) {
    const target = captured.get(id), entry = session.entries.get(id);
    if (closed.has(id)) {
      if (entry) throw { code: 'workspaceTrashOpenDocuments' };
    } else if (entry !== target.entry || entry.buffer !== target.buffer || entry.buffer.isDisposed?.() || entry.metadata.path !== target.path
      || entry.metadata.name !== target.name || entry.metadata.version !== target.version
      || entry.metadata.revision !== target.revision || session.saves.has(id) || session.diskReads.has(id)) {
      throw { code: 'documentChanged' };
    }
  }
}

// Like main closeDocument: close clean, unpinned tabs individually, remember up
// to ten, and create a blank guide tab when the final tab closes. No save dialog.
export async function closeWorkspaceTrashDocuments(session, captured, ids,
  { isCurrent = () => true, flushBeforeRelease = async () => {}, restoreReleasedDocument, onClosed = () => {} } = {}) {
  if (typeof restoreReleasedDocument !== 'function') throw { code: 'desktopRequired' };
  const closed = new Set();
  const check = () => {
    if (!isCurrent()) throw { code: 'workspaceChanged' };
    assertTrashDocuments(session, captured, ids, closed);
  };
  for (const id of ids) {
    check(); await flushBeforeRelease(); check();
    try { await session.platform.releaseDocument(id, { remember: true }); check(); }
    catch (error) {
      // Keep the current model saveable if it changed while the native close
      // acknowledgement was in flight. Already-removed tabs are not restored.
      if (session.entries.has(id)) await restoreReleasedDocument(id);
      throw error;
    }
    closed.add(id);
    session.remove(id, { remember: true });
    onClosed(id);
    if (!session.entries.size) session.newDocument({ welcome: true });
  }
  check();
  return [...closed];
}
