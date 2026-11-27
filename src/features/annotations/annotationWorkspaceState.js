export function workspacePath(workspace) {
  return typeof workspace === 'string' ? workspace : workspace?.path ?? null;
}

export function documentWorkspaceIdentity(store, documentId, metadata) {
  if (!store.workspaceConfigured) return { ...metadata, documentId };
  const membership = store.memberships.get(documentId);
  const belongs = !!metadata.path && membership?.path === metadata.path && !!store.workspaceRoot;
  return { ...metadata, documentId, workspaceRoot: belongs ? store.workspaceRoot : null,
    relativePath: belongs ? membership.relativePath : null };
}

export function setAnnotationWorkspace(store, workspace, files) {
  const changed = store.workspace !== workspace;
  if (!changed && files === undefined && store.workspaceConfigured) return;
  store.workspaceConfigured = true;
  store.workspace = workspace;
  store.workspaceRoot = workspacePath(workspace);
  if (changed && store.workspaceService) for (const record of store.documents.values()) if (record.identity.path) {
    record.pendingWorkspace = workspace;
    if (workspace) record.controller.beginWorkspaceChange();
    else record.controller.cancelWorkspaceChange();
  }
  if (changed || files !== undefined) {
    store.memberships = new Map((files ?? []).filter((file) => file.documentId)
      .map((file) => [file.documentId, file]));
    store.workspaceFiles = new Map((files ?? []).map((file) => [file.path, file]));
  }
  for (const record of store.documents.values()) {
    store.ensureDocument(record.identity.documentId, record.model, record.identity);
  }
  store.publish();
}

export function applyAnnotationWorkspaceSnapshot(store, result, captured) {
  store.persistence.replaceWorkspace(result.rootPath, result.files);
  store.suppressWrites += 1;
  try {
    const moves = store.workspaceService?.pendingMoves ?? new Map();
    const sourceId = (file) => [...moves].find(([, move]) => move.sourcePath === file.path)?.[0];
    // A first-read Save As loads the old records before considering an empty new destination.
    const files = [...result.files].sort((a, b) => Number(!!sourceId(b)) - Number(!!sourceId(a)));
    for (const file of files) {
      const id = sourceId(file) ?? file.documentId, record = store.documents.get(id);
      if (!record || !sourceId(file) && record.identity.path !== file.path || record.model.isDisposed?.()) continue;
      if (record.pendingWorkspace === store.workspace && store.workspace) {
        record.controller.restoreWorkspaceRecords(file);
        record.pendingWorkspace = null;
        record.initializedKinds = new Set(['bookmarks', 'markers']);
        record.initialOperations.bookmarks.clear(); record.initialOperations.markers.clear();
      } else restoreUntouchedKinds(record, file, captured.get(id));
    }
    const inside = new Set(result.files.filter((file) => file.documentId).map((file) => file.documentId));
    for (const [id, record] of store.documents) if (record.pendingWorkspace === store.workspace && !inside.has(id)) {
      record.controller.cancelWorkspaceChange(); record.pendingWorkspace = null;
    }
    setAnnotationWorkspace(store, store.workspace, result.files);
    // Current model records win over late reads, including a locally removed mark.
    for (const record of store.documents.values()) if (record.identity.workspaceRoot === result.rootPath) {
      store.persistence.set(record.identity, record.controller.getSnapshot());
    }
  } finally { store.suppressWrites -= 1; }
  store.publish();
}

export function annotationVersions(store) {
  return new Map([...store.documents].map(([id, record]) => [id,
    { record, revision: record.localRevision, kindRevisions: { ...record.kindRevisions }, version: record.model.getVersionId?.() }]));
}

function restoreUntouchedKinds(record, file, before) {
  // Initial records use main's saved line numbers; only explicit operations on the same line replace them.
  for (const [field, normalize] of [['bookmarks', normalizeBookmarks], ['markers', normalizeMarkers]]) {
    if (before?.record !== record || record.initializedKinds.has(field)) continue;
    const current = record.controller.getSnapshot()[field];
    if (!record.initialClears.has(field)) {
      const occupied = new Set(current.map((item) => item.line)), operated = record.initialOperations[field];
      const clamped = new Map(normalize(file[field]).map((value) =>
        [Math.min(value.line, record.model.getLineCount()), value]));
      for (const [line, value] of clamped) {
        if (occupied.has(line) || operated.has(line)) continue;
        if (field === 'bookmarks') record.controller.toggleBookmark(line);
        else record.controller.setMarker(line, value.styleId);
      }
    }
    // Add to the existing controller, preserving the other kind's anchors and text undo positions.
    record.initializedKinds.add(field);
    record.initialOperations[field].clear();
  }
}

export function recordInitialAnnotationOperation(record, field, line, value) {
  if (record.initializedKinds.has(field)) return false;
  record.initialOperations[field].set(line, value);
  return true;
}
import { normalizeBookmarks, normalizeMarkers } from './annotationPersistence.js';
