import { detectLineEnding } from './lineEndings.js';

export function replaceDiskText(session, entry, file) {
  const eol = file.eol ?? detectLineEnding(file.text);
  entry.buffer.streamed = !!file.factory;
  entry.endings.clear();
  entry.nextLineEnding = eol;
  if (entry.buffer.replaceFromDisk) entry.buffer.replaceFromDisk(file.factory ?? file.text, eol);
  else entry.buffer.setValue(file.text);
  Object.assign(entry.metadata, { path: file.path ?? entry.metadata.path, name: file.name ?? entry.metadata.name,
    encoding: file.encoding, bom: file.bom, version: file.version, eol, streamed: !!file.factory, streamBytes: file.streamBytes, dirty: false, external: null });
  entry.buffer.documentEnding = eol;
  entry.savedVersion = entry.buffer.getAlternativeVersionId();
  entry.endings.set(entry.savedVersion, eol);
  entry.ignoredDiskToken = null;
  entry.failedDiskToken = null;
  session.publish();
}
