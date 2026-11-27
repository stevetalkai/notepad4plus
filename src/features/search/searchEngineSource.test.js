// Migrated from main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/searchEngine.js.
import test from "node:test";
import assert from "node:assert/strict";
import {
  MULTI_KEYWORD_HIGHLIGHT_MAX_RANGES,
  MULTI_KEYWORD_MAX_TOKENS,
  createSearchEngine,
  findMultiKeywordHighlightRanges,
  findMultiKeywordLineMatch,
  findMultiKeywordParagraphMatch,
  splitParagraphs,
  parseMultiKeywordTokens
} from "./searchEngine.js";

test("parses multi-keyword query by whitespace", () => {
  assert.deepEqual(parseMultiKeywordTokens(" swift   性能\t卡顿 "), ["swift", "性能", "卡顿"]);
});

test("matches multi-keyword lines without requiring order", () => {
  const match = findMultiKeywordLineMatch("卡顿来自 SwiftUI 性能问题", ["swift", "性能", "卡顿"], false);

  assert.deepEqual(match, { startColumn: 1, endColumn: 3 });
});

test("respects match case for multi-keyword lines", () => {
  assert.equal(findMultiKeywordLineMatch("Swift 性能 卡顿", ["swift", "性能"], true), null);
  assert.deepEqual(
    findMultiKeywordLineMatch("Swift 性能 卡顿", ["swift", "性能"], false),
    { startColumn: 1, endColumn: 6 }
  );
});

test("splits paragraphs by blank lines", () => {
  assert.deepEqual(splitParagraphs(["AI notes", "CLI tools", "", "AI only"]), [
    {
      startLineNumber: 1,
      endLineNumber: 2,
      lines: ["AI notes", "CLI tools"]
    },
    {
      startLineNumber: 4,
      endLineNumber: 4,
      lines: ["AI only"]
    }
  ]);
});

test("matches multi-keyword paragraphs across lines", () => {
  const match = findMultiKeywordParagraphMatch(
    ["AI tools are common", "CLI agents are practical"],
    ["AI", "CLI"],
    false
  );

  assert.deepEqual(match, { lineOffset: 0, startColumn: 1, endColumn: 3 });
});

test("does not match multi-keyword paragraphs split by blank lines", () => {
  const paragraphs = splitParagraphs(["AI tools are common", "", "CLI agents are practical"]);
  const matches = paragraphs
    .map((paragraph) => findMultiKeywordParagraphMatch(paragraph.lines, ["AI", "CLI"], false))
    .filter(Boolean);

  assert.deepEqual(matches, []);
});

test("builds highlight ranges for every keyword in the current line", () => {
  assert.deepEqual(
    findMultiKeywordHighlightRanges(["AI tools use CLI commands"], ["AI", "CLI"], true, 7),
    [
      { startLineNumber: 7, startColumn: 1, endLineNumber: 7, endColumn: 3 },
      { startLineNumber: 7, startColumn: 14, endLineNumber: 7, endColumn: 17 }
    ]
  );
});

test("builds highlight ranges across a paragraph", () => {
  assert.deepEqual(
    findMultiKeywordHighlightRanges(["AI tools", "CLI commands"], ["AI", "CLI"], true, 3),
    [
      { startLineNumber: 3, startColumn: 1, endLineNumber: 3, endColumn: 3 },
      { startLineNumber: 4, startColumn: 1, endLineNumber: 4, endColumn: 4 }
    ]
  );
});

test("caps multi-keyword highlight ranges", () => {
  const lines = ["AI ".repeat(80), "CLI ".repeat(80)];
  const ranges = findMultiKeywordHighlightRanges(
    lines,
    ["AI", "CLI"],
    true,
    1,
    MULTI_KEYWORD_HIGHLIGHT_MAX_RANGES
  );

  assert.equal(ranges.length, MULTI_KEYWORD_HIGHLIGHT_MAX_RANGES);
  assert.equal(ranges.some((range) => range.startLineNumber === 2), true);
});

test("documents the multi-keyword token limit", () => {
  const tokens = parseMultiKeywordTokens("a b c d e f g h i");

  assert.equal(MULTI_KEYWORD_MAX_TOKENS, 8);
  assert.equal(tokens.length > MULTI_KEYWORD_MAX_TOKENS, true);
});

test("clears keyword decorations when preview search fails", () => {
  const model = {
    getLineCount: () => 1,
    getLineContent: () => "AI tools use CLI commands",
    getLineMaxColumn: () => 27,
    isDisposed: () => false,
    findMatches: (query, _searchOnlyEditableRange, isRegex) => {
      if (isRegex && query === "[") {
        throw new Error("invalid regex");
      }
      return [];
    }
  };
  const decorationCalls = [];
  const editor = {
    getModel: () => model,
    getSelection: () => null,
    setSelection: () => {},
    revealRangeInCenter: () => {},
    focus: () => {},
    deltaDecorations: (oldDecorations, newDecorations) => {
      decorationCalls.push({ oldDecorations, newDecorations });
      return newDecorations.map((_, index) => `decoration-${index + 1}`);
    }
  };
  const engine = createSearchEngine(editor, () => {});

  engine.preview({
    query: "AI CLI",
    mode: "multiKeywordLine",
    matchCase: true
  });
  engine.preview({
    query: "[",
    isRegex: true,
    matchCase: true
  });

  const lastCall = decorationCalls.at(-1);
  assert.deepEqual(lastCall.oldDecorations, ["decoration-1", "decoration-2"]);
  assert.deepEqual(lastCall.newDecorations, []);
});

test("debounces paragraph preview scans", () => {
  let lineCountCalls = 0;
  const model = {
    getLineCount: () => {
      lineCountCalls += 1;
      return 2;
    },
    getLineContent: (lineNumber) => lineNumber === 1 ? "AI tools" : "CLI commands",
    getLineMaxColumn: () => 13,
    isDisposed: () => false,
    findMatches: () => []
  };
  const editor = {
    getModel: () => model,
    getSelection: () => null,
    setSelection: () => {},
    revealRangeInCenter: () => {},
    focus: () => {},
    deltaDecorations: (_oldDecorations, newDecorations) => newDecorations.map((_, index) => `decoration-${index}`)
  };
  let scheduled = [];
  const engine = createSearchEngine(editor, () => {}, {
    previewDebounceMs: 100,
    setTimeout: (callback) => {
      scheduled.push(callback);
      return callback;
    },
    clearTimeout: (callback) => {
      scheduled = scheduled.filter((scheduledCallback) => scheduledCallback !== callback);
    }
  });

  engine.preview({
    query: "AI CLI",
    mode: "multiKeywordParagraph",
    matchCase: true
  });
  engine.preview({
    query: "AI CLI tools",
    mode: "multiKeywordParagraph",
    matchCase: true
  });

  assert.equal(lineCountCalls, 0);
  assert.equal(scheduled.length, 1);

  scheduled[0]();

  assert.ok(lineCountCalls > 0);
});
