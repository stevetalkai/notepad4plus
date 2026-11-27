import { snapshotText } from '../editor/streamed/saveBuffer.js';
import { documentText } from './formatOperations.js';

export function usesDraftFile(entry) {
  return entry.metadata.streamed || entry.buffer.getValueLength?.() > 2 * 1024 * 1024;
}

// The startup manifest and renderer checkpoint share the same immutable revision.
export function draftContents(session, entry) {
  const { revision, eol, encoding } = entry.metadata;
  if (!usesDraftFile(entry)) return { text: documentText(entry), encoding, eol };
  const previous = entry.draftCache;
  if (previous?.revision === revision && previous.eol === eol && previous.encoding === encoding) return previous.contents;
  const snapshot = entry.buffer.createSnapshot(false), platform = session.platform;
  const streamed = !!entry.metadata.streamed;
  const contents = (async () => {
    const token = await platform.beginDraft();
    let index = 0;
    try {
      for (const text of snapshotText(snapshot, eol)) await platform.appendDraft({ token, index: index++, text });
      return { draft: await platform.finishDraft({ token, chunks: index, commit: true }), encoding, eol, streamed };
    } catch (error) {
      await platform.finishDraft({ token, chunks: index, commit: false }).catch(() => {});
      throw error;
    }
  })();
  contents.catch(() => { if (entry.draftCache?.contents === contents) entry.draftCache = null; });
  entry.draftCache = { revision, eol, encoding, contents };
  return contents;
}

export function resolveDrafts(request) {
  const pending = request.items.filter(item => item.contents?.then);
  if (!pending.length) return request;
  return Promise.all(pending.map(async item => { item.contents = await item.contents; })).then(() => request);
}
