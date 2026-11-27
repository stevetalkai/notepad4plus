import { applyLineEnding } from './lineEndings.js';
import { replaceDiskText } from './replaceDiskText.js';

export function documentText(entry) {
  if (entry.metadata.streamed) throw { code: 'largeFileAction' };
  return entry.buffer.serializeText?.(entry.metadata.eol) ?? applyLineEnding(entry.buffer.getValue(), entry.metadata.eol);
}

export function convertLineEnding(session, id, ending) {
  const entry = session.entries.get(id);
  if (!entry) return false;
  if (entry.metadata.streamed) {
    if (entry.metadata.eol !== ending) { entry.nextLineEnding = ending; entry.buffer.changeLineEnding(ending); }
    return true;
  }
  const converted = applyLineEnding(documentText(entry), ending);
  if (converted === documentText(entry)) {
    entry.metadata.eol = ending;
    entry.buffer.documentEnding = ending;
    entry.endings.set(entry.buffer.getAlternativeVersionId(), ending);
    session.publish();
    return true;
  }
  entry.nextLineEnding = ending;
  if (entry.buffer.changeLineEnding) entry.buffer.changeLineEnding(ending);
  else entry.buffer.setValue(converted);
  return true;
}

export async function saveEncoding(session, id, encoding) {
  const entry = session.entries.get(id);
  if (!entry) return false;
  if (session.saves.has(id)) throw { code: 'documentBusy' };
  if (entry.metadata.path) return session.save(id, { encoding });
  entry.metadata.encoding = encoding;
  session.publish();
  return true;
}

export async function redecode(session, id, encoding) {
  const entry = session.entries.get(id);
  if (!entry?.metadata.path) throw { code: 'fileRequired' };
  if (entry.metadata.dirty) throw { code: 'unsavedRedecode' };
  if (session.saves.has(id)) throw { code: 'documentBusy' };
  const revision = entry.metadata.revision;
  if (entry.metadata.streamed || session.platform.readDocumentRange) return session.reloadDiskDocument(id, { expectedRevision: revision, encoding });
  const result = await session.platform.redecodeDocument(id, encoding);
  if (session.entries.get(id) !== entry || entry.metadata.revision !== revision || entry.metadata.dirty) {
    throw { code: 'documentChanged' };
  }
  replaceDiskText(session, entry, result);
  return true;
}
