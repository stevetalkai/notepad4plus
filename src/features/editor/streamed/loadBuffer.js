import { PieceTreeTextBufferBuilder } from 'monaco-editor/esm/vs/editor/common/model/pieceTreeTextBuffer/pieceTreeTextBufferBuilder.js';
import { readStreamedText } from './streamedChunkReader.js';

export async function loadBuffer(file, platform) {
  const builder = new PieceTreeTextBufferBuilder();
  const totalBytes = file.draft?.bytes ?? file.streamBytes;
  const label = file.draft ? 'utf-8' : file.encoding;
  let cr = 0, lf = 0, pairs = 0, trailingCR = false;
  await readStreamedText({ totalBytes, chunkBytes: 2 * 1024 * 1024,
    encodingLabel: ({ 'latin-1': 'iso-8859-1', 'windows-949': 'euc-kr', 'shift-jis': 'shift_jis' })[label] ?? label,
    async fetchRange(start, end) {
      const range = { offset: start, length: end - start + 1 };
      const data = file.draft ? await platform.readDraftRange({ token: file.draft.token, ...range })
        : await platform.readDocumentRange({ id: file.id, version: file.version, ticket: file.ticket ?? null, ...range });
      const bytes = new Uint8Array(data);
      if (bytes.length !== range.length) throw { code: 'documentChanged' };
      return { bytes, total: totalBytes };
    },
    onText(text) {
      if (text.includes('\0') && !label.startsWith('utf-16')) throw { code: 'binary' };
      if (label === 'ascii' && /[^\x00-\x7f]/.test(text)) throw { code: 'encoding' };
      if (trailingCR && text.startsWith('\n')) pairs++;
      for (let at = text.indexOf('\r'); at >= 0; at = text.indexOf('\r', at + 1)) {
        cr++; if (text.charCodeAt(at + 1) === 10) pairs++;
      }
      for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) lf++;
      trailingCR = text.endsWith('\r'); builder.acceptChunk(text);
    },
  });
  const eol = !totalBytes ? 'LF' : pairs >= lf - pairs && pairs >= cr - pairs ? 'CRLF' : cr > lf ? 'CR' : 'LF';
  return { ...file, text: '', factory: builder.finish(), eol: file.eol ?? eol };
}
