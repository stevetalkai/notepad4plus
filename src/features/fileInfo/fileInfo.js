import { getDocumentStatistics } from '../editor/statistics.js';

const newlines = /[\n\r\v\f\u0085\u2028\u2029]/g;

export function captureFileInfo(document) {
  const text = document.text;
  const statistics = getDocumentStatistics({ getValue: () => text });
  // Foundation components(separatedBy: .newlines) separates CR and LF
  // individually, although Swift Character treats CRLF as one character.
  let lines = text.length ? 1 : 0;
  for (const _ of text.matchAll(newlines)) lines += 1;
  return Object.freeze({
    id: document.id, name: document.name, path: document.path,
    encoding: document.encoding, eol: document.eol, language: document.language,
    lines, words: statistics.words, characters: statistics.characters,
    charactersNoSpaces: statistics.charactersNoSpaces,
    fileSizeBytes: null, md5: null, sha256: null, diskVersion: null,
    status: document.path ? 'loading' : 'ready',
  });
}

export function fileSizeDisplay(bytes) {
  if (bytes === null) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function validateDiskInfo(result, id) {
  if (!result || result.id !== id || !Number.isSafeInteger(result.fileSizeBytes)
    || result.fileSizeBytes < 0
    || typeof result.md5 !== 'string' || typeof result.sha256 !== 'string'
    || !/^[a-f0-9]{32}$/.test(result.md5) || !/^[a-f0-9]{64}$/.test(result.sha256)
    || result.diskVersion !== result.sha256) throw new Error('Invalid file information');
  return { fileSizeBytes: result.fileSizeBytes, md5: result.md5, sha256: result.sha256, diskVersion: result.diskVersion };
}

// Cancelling only discards the native result; it does not touch a document,
// save baseline or editor model. Each dialog owns an independent request.
export function requestFileInfo(document, platform, publish, initial = captureFileInfo(document)) {
  let active = true;
  publish(initial);
  if (initial.path) {
    Promise.resolve().then(() => active ? platform.getFileInfo(initial.id) : null).then((result) => {
      if (active) publish(Object.freeze({ ...initial, ...validateDiskInfo(result, initial.id), status: 'ready' }));
    }).catch(() => {
      if (active) publish(Object.freeze({ ...initial, status: 'failed' }));
    });
  }
  return () => { active = false; };
}
