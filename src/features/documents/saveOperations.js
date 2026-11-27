import { saveBuffer } from '../editor/streamed/saveBuffer.js';
import { documentText } from './formatOperations.js';
import { suggestedSaveFileName } from './saveFileName.js';

export async function withAutoSavePaused(session, action) {
  session.autoSavePauseCount += 1;
  try { return await action(); }
  finally { session.autoSavePauseCount -= 1; }
}

export function saveDocument(session, id, { saveAs = false, encoding, automatic = false } = {}) {
  const notSaved = () => automatic ? { saved: false, warning: null } : false;
  if (session.disposed) return Promise.resolve(notSaved());
  const previous = session.saves.get(id);
  if (previous) {
    if (automatic) return Promise.resolve(notSaved());
    if (session.saveKinds.get(id) === 'automatic') {
      const entry = session.entries.get(id);
      // A manual save needs its own current text, encoding and destination.
      const queued = previous.catch(() => false).then(() => {
        if (session.saves.get(id) === queued) {
          session.saves.delete(id);
          session.saveKinds.delete(id);
        }
        return session.entries.get(id) === entry ? saveDocument(session, id, { saveAs, encoding }) : false;
      });
      // Close/quit must wait for the user's queued manual request as well.
      session.saves.set(id, queued);
      session.saveKinds.set(id, 'manual');
      return queued;
    }
    return previous;
  }
  const entry = session.entries.get(id);
  if (!entry) return Promise.resolve(notSaved());
  const { metadata, buffer } = entry;
  if (automatic && (!metadata.path || !metadata.dirty || metadata.readOnlyInEditor
    || session.saves.size || session.diskReads.has(id) || session.autoSavePauseCount)) {
    return Promise.resolve(notSaved());
  }
  const savedVersion = buffer.getAlternativeVersionId();
  const savedRevision = metadata.revision;
  const request = automatic
    ? { id, ...(metadata.streamed ? {} : { text: documentText(entry) }), encoding: metadata.encoding, version: metadata.version }
    : { id, ...(metadata.streamed ? {} : { text: documentText(entry) }), name: suggestedSaveFileName(entry), saveAs,
      encoding: encoding ?? metadata.encoding, version: metadata.version };
  let finish, fail;
  const pending = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
  // Register before calling the platform: even a synchronous failure must
  // release this exact operation and cannot leave a permanently busy document.
  session.saves.set(id, pending);
  session.saveKinds.set(id, automatic ? 'automatic' : 'manual');
  metadata.saving = true;
  session.publish();
  (async () => {
    try {
      const response = metadata.streamed ? await saveBuffer(session.platform, { ...request,
        name: metadata.name, saveAs: !!saveAs }, entry) : await (automatic ? session.platform.autoSaveDocument(request) : session.platform.saveDocument(request));
      const result = automatic && !metadata.streamed ? response?.document : response;
      if (!result || session.disposed || session.entries.get(id) !== entry) return notSaved();
      Object.assign(metadata, { path: result.path, name: result.name, encoding: result.encoding,
        bom: result.bom, version: result.version, welcome: false, lastSaveKind: automatic ? 'automatic' : 'manual' });
      if (metadata.streamed) metadata.streamBytes = result.streamBytes ?? null;
      entry.savedVersion = savedVersion;
      entry.savedText = null;
      metadata.dirty = buffer.getAlternativeVersionId() !== savedVersion;
      metadata.external = null;
      entry.ignoredDiskToken = null;
      entry.failedDiskToken = null;
      await session.refreshRecent();
      return automatic ? { saved: true, warning: response.warning ?? null, revision: savedRevision } : true;
    } finally {
      metadata.saving = false;
      if (session.saves.get(id) === pending) {
        session.saves.delete(id);
        session.saveKinds.delete(id);
      }
      if (!session.disposed) session.publish();
    }
  })().then(finish, fail);
  return pending;
}
