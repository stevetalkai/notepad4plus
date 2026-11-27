import { readSnapshotChunks } from './streamedSaveChunks.js';

export function* snapshotText(snapshot, ending) {
  const target = { LF: '\n', CRLF: '\r\n', CR: '\r' }[ending];
  let trailingCR = false;
  for (let chunk of readSnapshotChunks(snapshot)) {
    if (trailingCR) chunk = '\r' + chunk;
    trailingCR = chunk.endsWith('\r');
    if (trailingCR) chunk = chunk.slice(0, -1);
    if (chunk) yield chunk.replace(/\r\n|\r|\n/g, target);
  }
  if (trailingCR) yield target;
}

export async function saveBuffer(platform, request, entry) {
  const copyOriginal = entry.metadata.streamBytes != null && !entry.metadata.dirty && request.encoding === entry.metadata.encoding;
  if (!entry.metadata.dirty && request.encoding === entry.metadata.encoding && entry.metadata.path && !request.saveAs) return { ...entry.metadata };
  const snapshot = copyOriginal ? null : entry.buffer.createSnapshot(false);
  const ending = entry.metadata.eol;
  const token = await platform.beginStreamSave({ ...request, copyOriginal });
  if (!token) return null;
  let chunks = 0;
  try {
    if (snapshot) for (const text of snapshotText(snapshot, ending)) {
      await platform.appendStreamSave({ token, index: chunks++, text });
    }
    return await platform.finishStreamSave({ token, chunks, commit: true });
  } catch (error) {
    await platform.finishStreamSave({ token, chunks, commit: false }).catch(() => {});
    throw error;
  }
}
