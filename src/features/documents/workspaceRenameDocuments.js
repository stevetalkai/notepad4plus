import { withAutoSavePaused } from './saveOperations.js';

// A rename changes native paths, not model text or the saved undo baseline.
export function captureRenameDocuments(session) {
  return new Map([...session.entries].map(([id, entry]) => [id,
    { entry, buffer: entry.buffer, path: entry.metadata.path, version: entry.metadata.version }]));
}

export function applyRenameDocuments(session, documents, captured) {
  const applied = [], errors = [];
  for (const document of documents) {
    const target = captured.get(document.id), entry = session.entries.get(document.id);
    if (session.disposed || !target || entry !== target.entry || entry.buffer !== target.buffer
      || entry.metadata.path !== target.path || document.oldPath !== target.path) continue;
    if (document.version !== target.version || entry.metadata.version !== target.version
      || typeof document.path !== 'string' || typeof document.name !== 'string') {
      errors.push({ code: 'documentChanged', detail: document.id });
      continue;
    }
    Object.assign(entry.metadata, { path: document.path, name: document.name });
    applied.push(document.id);
  }
  if (applied.length) session.publish();
  return { applied, errors };
}

// Existing saves finish before the native move. New manual saves wait until
// returned paths have been installed, then capture their current text and name.
export function runFileRename(session, action) {
  const previous = session.fileRenamePending;
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  session.fileRenamePending = pending;
  return withAutoSavePaused(session, async () => {
    try {
      await previous;
      while (session.saves.size) {
        const results = await Promise.allSettled([...session.saves.values()]);
        const failed = results.find(result => result.status === 'rejected');
        if (failed) throw failed.reason;
      }
      if (session.disposed || session.restoring) throw { code: 'documentBusy' };
      return await action();
    } finally {
      if (session.fileRenamePending === pending) session.fileRenamePending = null;
      finish();
    }
  });
}
