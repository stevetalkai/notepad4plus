export const lineEndings = ['LF', 'CRLF', 'CR'];

// Match main's dominant-ending rule, including CRLF on a nonempty single line.
export function detectLineEnding(text) {
  if (!text) return 'LF';
  const firstCR = text.indexOf('\r');
  if (firstCR < 0) return text.includes('\n') ? 'LF' : 'CRLF';
  if (!text.includes('\n')) return 'CR';
  let crlf = 0, cr = 0, lf = 0;
  for (let at = firstCR; at >= 0; at = text.indexOf('\r', at + 1)) {
    if (text.charCodeAt(at + 1) === 10) crlf++; else cr++;
  }
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) lf++;
  lf -= crlf;
  if (crlf >= lf && crlf >= cr) return 'CRLF';
  return cr > lf ? 'CR' : 'LF';
}

export function applyLineEnding(text, ending) {
  if (!lineEndings.includes(ending)) throw { code: 'lineEnding' };
  const normalized = text.replace(/\r\n|\r/g, '\n');
  return ending === 'LF' ? normalized : normalized.replace(/\n/g, ending === 'CRLF' ? '\r\n' : '\r');
}
