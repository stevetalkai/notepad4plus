import { prepareFile, watchDocumentBuffer } from './documentEntry.js';
import { documentText } from './formatOperations.js';
import { replaceDiskText } from './replaceDiskText.js';

export function diskToken(status) { return status.version ?? `${status.kind}:${status.detail ?? ''}`; }

function requireUnchanged(session, preview) {
  preview.requireCurrent?.();
  const { entry } = preview;
  if (session.disposed || session.entries.get(preview.id) !== entry || entry.metadata.path !== preview.path
    || entry.metadata.revision !== preview.revision || entry.metadata.version !== preview.baseVersion) throw { code: 'documentChanged' };
  if (session.saves.has(preview.id)) throw { code: 'documentBusy' };
}

export async function readDiskPreview(session, id, { expectedRevision, includeCurrentText = false, requireCurrent, encoding } = {}) {
  requireCurrent?.();
  const entry = session.entries.get(id);
  if (!entry?.metadata.path) throw { code: 'fileRequired' };
  if (session.saves.has(id) || session.diskReads.has(id)) throw { code: 'documentBusy' };
  if (expectedRevision !== undefined && entry.metadata.revision !== expectedRevision) throw { code: 'documentChanged' };
  if (includeCurrentText && entry.metadata.streamed) throw { code: 'largeFileAction' };
  const preview = { id, entry, name: entry.metadata.name, path: entry.metadata.path,
    revision: entry.metadata.revision, baseVersion: entry.metadata.version, dirty: entry.metadata.dirty,
    currentText: includeCurrentText ? documentText(entry) : undefined, requireCurrent };
  session.diskReads.add(id);
  try {
    const result = await session.platform.readDiskDocument(id, encoding);
    requireUnchanged(session, preview);
    if (includeCurrentText && result.document.streamBytes != null) throw { code: 'largeFileAction' };
    return { ...preview, ...result };
  } finally { session.diskReads.delete(id); }
}

export async function applyDiskPreview(session, preview) {
  requireUnchanged(session, preview);
  if (session.diskReads.has(preview.id)) throw { code: 'documentBusy' };
  session.diskReads.add(preview.id);
  let replacement;
  try {
    const prepared = await prepareFile(session, { ...preview.document, ticket: preview.ticket });
    requireUnchanged(session, preview);
    if (prepared.factory || preview.entry.metadata.streamed) {
      // Monaco setValue(factory) materializes the entire text for its change event.
      // Build the new model separately and keep the old one until the native version is accepted.
      replacement = session.createBuffer({ ...prepared, preferredLanguage: preview.entry.buffer.preferredLanguage });
      replacement.preferredLanguage = preview.entry.buffer.preferredLanguage;
    }
    const accepted = await session.platform.acceptDiskDocument(preview.id, preview.ticket);
    try { requireUnchanged(session, preview); }
    catch (error) {
      if (session.entries.get(preview.id) === preview.entry) {
        preview.entry.metadata.external = { id: preview.id, kind: 'changed', version: preview.document.version,
          token: preview.document.version, detail: null };
        session.publish();
      }
      throw error;
    }
    if (replacement) {
      const entry = preview.entry, oldBuffer = entry.buffer;
      entry.changeListener.dispose();
      entry.buffer = replacement;
      replacement = null;
      const eol = entry.buffer.documentEnding;
      Object.assign(entry.metadata, { name: accepted.name, path: accepted.path, encoding: accepted.encoding,
        bom: accepted.bom, version: accepted.version, streamBytes: accepted.streamBytes, streamed: !!prepared.factory,
        eol, dirty: false, external: null, revision: entry.metadata.revision + 1 });
      entry.savedVersion = entry.buffer.getAlternativeVersionId();
      entry.endings = new Map([[entry.savedVersion, eol]]);
      entry.ignoredDiskToken = entry.failedDiskToken = null;
      watchDocumentBuffer(session, entry);
      session.publish();
      oldBuffer.dispose();
    } else replaceDiskText(session, preview.entry, { ...accepted, text: prepared.text });
    return true;
  } finally { replacement?.dispose(); session.diskReads.delete(preview.id); }
}

export async function reloadDiskDocument(session, id, options = {}) {
  return applyDiskPreview(session, await readDiskPreview(session, id, options));
}

export function ignoreDiskChange(session, id) {
  const entry = session.entries.get(id);
  if (!entry?.metadata.external) return;
  entry.ignoredDiskToken = entry.metadata.external.token;
  entry.metadata.external = null;
  session.publish();
}
