import { normalizePreviewPath, dirtyReplacePreviewDocuments, dirtyReplacePreviewError } from '../folderReplace/folderReplacePreviewState.js';

// Share the existing file-operation wait with rename: automatic saving pauses, existing
// saves finish, and new manual saves capture their text only after this action settles.
export function runWorkspaceReplace(session, action) { return session.runFileRename(action); }

export function captureWorkspaceReplaceDocuments(session, files) {
  const captured = new Map();
  for (const [id, entry] of session.entries) {
    if (!entry.metadata.path) continue;
    const fileIds = files.filter(file => normalizePreviewPath(file.path) === normalizePreviewPath(entry.metadata.path)).map(file => file.id);
    if (!fileIds.length) continue;
    captured.set(id, Object.freeze({ id, entry, buffer: entry.buffer, path: entry.metadata.path,
      revision: entry.metadata.revision, version: entry.metadata.version, fileIds: Object.freeze(fileIds) }));
  }
  return captured;
}

export function sameWorkspaceReplaceDocument(session, target, { allowOwnRead = false } = {}) {
  const entry = session.entries.get(target.id);
  return !session.disposed && !session.restoring && entry === target.entry && entry.buffer === target.buffer
    && entry.metadata.path === target.path && entry.metadata.revision === target.revision
    && entry.metadata.version === target.version && !entry.metadata.dirty && !entry.metadata.saving
    && !session.saves.has(target.id) && (allowOwnRead || !session.diskReads.has(target.id));
}

export function requireWorkspaceReplaceDocuments(session, captured, files) {
  if (session.disposed || session.restoring) throw { code: 'documentChanged' };
  const dirty = dirtyReplacePreviewDocuments(session, files);
  if (dirty.length) throw dirtyReplacePreviewError(dirty);
  const current = captureWorkspaceReplaceDocuments(session, files);
  if (current.size !== captured.size || [...current.keys()].some(id => !captured.has(id))) throw { code: 'documentChanged' };
  for (const target of captured.values()) {
    if (session.saves.has(target.id) || session.diskReads.has(target.id)) {
      throw { localizationKey: 'app.workspace_replace_documents_busy' };
    }
    if (!sameWorkspaceReplaceDocument(session, target)) throw { code: 'documentChanged' };
  }
}

// Native document IDs identify real registered files, including native names which have
// identical lossy display paths. Never open/register a file by a displayed result path.
export async function reloadWorkspaceReplaceDocuments(session, captured, result) {
  const reloaded = [], skipped = [], errors = [];
  for (const file of result.writtenFiles) {
    for (const id of file.documentIds) {
      const target = captured.get(id);
      if (!target?.fileIds.includes(file.id) || !sameWorkspaceReplaceDocument(session, target)) { skipped.push(id); continue; }
      const requireCurrent = () => {
        // Disk reads add their own ID to diskReads; it is not a concurrent read here.
        if (!sameWorkspaceReplaceDocument(session, target, { allowOwnRead: true })) throw { code: 'documentChanged' };
      };
      try {
        await session.reloadDiskDocument(id, { expectedRevision: target.revision, requireCurrent });
        reloaded.push(id);
      } catch (error) { errors.push({ id, error }); }
    }
  }
  return { reloaded, skipped, errors };
}
