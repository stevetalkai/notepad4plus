import { graphemeSegments } from 'unicode-segmenter/grapheme';

const cache = new WeakMap();
const finalRefreshes = new WeakMap();
const graphemes = typeof globalThis.Intl?.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const whitespace = /^\p{White_Space}/u;
const empty = Object.freeze({ characters: 0, charactersNoSpaces: 0, words: 0, lines: 1, totalChars: 0 });

function countText(text) {
  let characters = 0, charactersNoSpaces = 0, words = 0, lines = 1, inWord = false;
  const countCharacter = (isWhitespace) => {
    characters += 1;
    if (isWhitespace) inWord = false;
    else {
      charactersNoSpaces += 1;
      if (!inWord) words += 1;
      inWord = true;
    }
  };
  const countAscii = (start, end) => {
    for (let index = start; index < end; index += 1) {
      const code = text.charCodeAt(index);
      if (code === 10) lines += 1;
      countCharacter(code === 32 || (code >= 9 && code <= 13));
      // Swift counts CRLF as one Character, while the line count still sees LF.
      if (code === 13 && index + 1 < end && text.charCodeAt(index + 1) === 10) {
        index += 1;
        lines += 1;
      }
    }
  };
  if (graphemes) {
    // Skip ASCII runs without segmenting every letter. containing() still
    // includes the preceding base of a combined Unicode character.
    const unicode = /[^\x00-\x7f]/g;
    let position = 0, segments;
    for (let match = unicode.exec(text); match; match = unicode.exec(text)) {
      segments ??= graphemes.segment(text);
      const { segment, index } = segments.containing(match.index);
      countAscii(position, index);
      countCharacter(whitespace.test(segment));
      position = index + segment.length;
      unicode.lastIndex = position;
    }
    countAscii(position, text.length);
  } else {
    // Unicode 17 UAX #29 fallback. Native ICU and Swift may use different
    // Unicode versions for newly assigned characters; never count code points.
    for (const { segment } of graphemeSegments(text)) {
      countCharacter(whitespace.test(segment));
      if (segment.includes('\n')) lines += 1;
    }
  }
  return Object.freeze({ characters, charactersNoSpaces, words, lines, totalChars: text.length });
}

// Only totals are retained; neither the original full text nor editor instances
// are held by this model-level cache shared by the primary and secondary views.
export function getDocumentStatistics(model) {
  if (!model || model.isDisposed?.()) return empty;
  const version = model.getVersionId?.() ?? model.getAlternativeVersionId?.();
  const ending = model.documentEnding;
  const length = model.getDocumentLength?.() ?? model.getValueLength?.();
  const previous = cache.get(model);
  if (version !== undefined && previous?.version === version && previous.ending === ending && previous.length === length) {
    return previous.statistics;
  }
  if (model.performanceLarge || model.streamed) {
    return { characters: null, words: null, charactersNoSpaces: null, lines: model.getLineCount(), totalChars: length };
  }
  const text = model.getDocumentText?.() ?? model.serializeText?.(ending) ?? model.getValue();
  const statistics = countText(text);
  if (version !== undefined) cache.set(model, { version, ending, length, statistics });
  return statistics;
}

// Disk/history replacement can finalize raw newline patterns after Monaco's
// content event. Refresh once after that operation, even if its version matches.
// A revision groups both views' final refresh; omitting it forces a refresh.
export function invalidateDocumentStatistics(model, revision) {
  if (!model || model.isDisposed?.()) return;
  if (revision === undefined) finalRefreshes.delete(model);
  else {
    const version = model.getVersionId?.() ?? model.getAlternativeVersionId?.();
    const ending = model.documentEnding;
    const previous = finalRefreshes.get(model);
    if (previous && previous.version === version && previous.revision === revision && previous.ending === ending) return;
    finalRefreshes.set(model, { version, revision, ending });
  }
  cache.delete(model);
}

// Match main's getSelection() semantics: only the primary selection, using
// Monaco's UTF-16 text and whitespace word count rather than document totals.
export function getSelectionStatistics(model, primarySelection) {
  if ((model?.performanceLarge || model?.streamed) && primarySelection) {
    return { selected: model.getValueLengthInRange(primarySelection), selectionWords: null };
  }
  const text = model && !model.isDisposed?.() && primarySelection ? model.getValueInRange(primarySelection) : '';
  return { selected: text.length, selectionWords: text.trim().split(/\s+/).filter(Boolean).length };
}
