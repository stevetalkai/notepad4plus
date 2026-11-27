// Migrated from main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/searchEngine.js.
export const MULTI_KEYWORD_MIN_TOKENS = 2;
export const MULTI_KEYWORD_MAX_TOKENS = 8;
export const MULTI_KEYWORD_HIGHLIGHT_MAX_RANGES = 64;

export function parseMultiKeywordTokens(query) {
  return String(query ?? "")
    .trim()
    .split(/\s+/u)
    .filter(Boolean);
}

export function normalizeSearchMode(mode) {
  if (mode === "multiKeywordParagraph") {
    return "multiKeywordParagraph";
  }
  if (mode === "multiKeywordLine" || mode === "multiKeyword") {
    return "multiKeywordLine";
  }
  return "standard";
}

export function isMultiKeywordMode(mode) {
  return mode === "multiKeywordLine" || mode === "multiKeywordParagraph";
}

export function containsAllTokens(text, tokens, matchCase) {
  const source = String(text ?? "");
  const haystack = matchCase ? source : source.toLocaleLowerCase();
  return tokens.every((token) => {
    const needle = matchCase ? token : token.toLocaleLowerCase();
    return haystack.includes(needle);
  });
}

function findEarliestTokenMatch(line, tokens, matchCase) {
  const source = String(line ?? "");
  const haystack = matchCase ? source : source.toLocaleLowerCase();
  let firstIndex = -1;
  let firstToken = "";

  for (const token of tokens) {
    const needle = matchCase ? token : token.toLocaleLowerCase();
    const index = haystack.indexOf(needle);
    if (firstIndex < 0 || index < firstIndex) {
      if (index < 0) {
        continue;
      }
      firstIndex = index;
      firstToken = token;
    }
  }

  if (firstIndex < 0) {
    return null;
  }

  return {
    startColumn: firstIndex + 1,
    endColumn: firstIndex + firstToken.length + 1
  };
}

export function findMultiKeywordLineMatch(line, tokens, matchCase) {
  if (!containsAllTokens(line, tokens, matchCase)) {
    return null;
  }
  return findEarliestTokenMatch(line, tokens, matchCase);
}

export function splitParagraphs(lines) {
  const sourceLines = Array.isArray(lines) ? lines.map((line) => String(line ?? "")) : [];
  const paragraphs = [];
  let currentLines = [];
  let currentStartLine = 1;

  for (let index = 0; index < sourceLines.length; index += 1) {
    const line = sourceLines[index];
    const lineNumber = index + 1;
    if (line.trim().length === 0) {
      if (currentLines.length > 0) {
        paragraphs.push({
          startLineNumber: currentStartLine,
          endLineNumber: lineNumber - 1,
          lines: currentLines
        });
        currentLines = [];
      }
      continue;
    }

    if (currentLines.length === 0) {
      currentStartLine = lineNumber;
    }
    currentLines.push(line);
  }

  if (currentLines.length > 0) {
    paragraphs.push({
      startLineNumber: currentStartLine,
      endLineNumber: sourceLines.length,
      lines: currentLines
    });
  }

  return paragraphs;
}

export function findMultiKeywordParagraphMatch(lines, tokens, matchCase) {
  const sourceLines = Array.isArray(lines) ? lines.map((line) => String(line ?? "")) : [];
  if (!containsAllTokens(sourceLines.join("\n"), tokens, matchCase)) {
    return null;
  }

  for (let lineOffset = 0; lineOffset < sourceLines.length; lineOffset += 1) {
    const match = findEarliestTokenMatch(sourceLines[lineOffset], tokens, matchCase);
    if (match) {
      return { lineOffset, ...match };
    }
  }

  return null;
}

export function findMultiKeywordHighlightRanges(
  lines,
  tokens,
  matchCase,
  startLineNumber = 1,
  maxRanges = MULTI_KEYWORD_HIGHLIGHT_MAX_RANGES
) {
  const sourceLines = Array.isArray(lines) ? lines.map((line) => String(line ?? "")) : [];
  const sourceTokens = Array.isArray(tokens) ? tokens.filter(Boolean) : [];
  if (sourceLines.length === 0 || sourceTokens.length === 0 || maxRanges <= 0) {
    return [];
  }

  const ranges = [];
  const seen = new Set();
  const maxPerToken = Math.max(1, Math.ceil(maxRanges / sourceTokens.length));

  for (const token of sourceTokens) {
    const needle = matchCase ? token : token.toLocaleLowerCase();
    let tokenRangeCount = 0;

    for (let lineOffset = 0; lineOffset < sourceLines.length; lineOffset += 1) {
      if (tokenRangeCount >= maxPerToken || ranges.length >= maxRanges) {
        break;
      }

      const line = sourceLines[lineOffset];
      const haystack = matchCase ? line : line.toLocaleLowerCase();
      let searchFrom = 0;

      while (tokenRangeCount < maxPerToken && ranges.length < maxRanges) {
        const index = haystack.indexOf(needle, searchFrom);
        if (index < 0) {
          break;
        }

        const lineNumber = startLineNumber + lineOffset;
        const startColumn = index + 1;
        const endColumn = index + token.length + 1;
        const key = `${lineNumber}:${startColumn}:${endColumn}`;
        if (!seen.has(key)) {
          seen.add(key);
          ranges.push({
            startLineNumber: lineNumber,
            startColumn,
            endLineNumber: lineNumber,
            endColumn
          });
          tokenRangeCount += 1;
        }

        searchFrom = index + Math.max(needle.length, 1);
      }
    }
  }

  return ranges.sort((left, right) => (
    left.startLineNumber - right.startLineNumber ||
    left.startColumn - right.startColumn ||
    left.endColumn - right.endColumn
  ));
}
