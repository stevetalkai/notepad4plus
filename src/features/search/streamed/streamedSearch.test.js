import test from "node:test";
import assert from "node:assert/strict";
import {
  STREAMED_SEARCH_MAX_SLICE_LINES,
  STREAMED_SEARCH_MIN_SLICE_LINES,
  ScanStatus,
  createFindMatchesMatcher,
  createLineMatcher,
  indexOfRange,
  initialSliceLines,
  isMultilineQuery,
  nextSliceLines,
  scanBackward,
  scanForward,
} from "./streamedSearch.js";
import { createSearchEngine } from "../searchEngine.js";

// MARK: - 假模型：按 Monaco 的语义实现 findMatches（单行查询逐行、按范围截子串；多行查询对范围文本整体匹配）

function escapeRegExp(source) {
  return source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function createFakeModel(text) {
  let lines = text.split("\n");
  let versionId = 1;
  let disposed = false;
  const undoStack = [];
  const model = {
    findMatchesCalls: 0,
    pushEditOperationsCalls: 0,
    getLineCount: () => lines.length,
    getLineContent: (line) => lines[line - 1],
    getLineMaxColumn: (line) => lines[line - 1].length + 1,
    getVersionId: () => versionId,
    getAlternativeVersionId: () => versionId,
    getValueLength: () => lines.reduce((sum, line) => sum + line.length + 1, -1),
    isDisposed: () => disposed,
    dispose: () => { disposed = true; },
    getText: () => lines.join("\n"),
    bumpVersion: () => { versionId += 1; },
    offsetAt(position) {
      let offset = 0;
      for (let line = 1; line < position.lineNumber; line += 1) offset += lines[line - 1].length + 1;
      return offset + position.column - 1;
    },
    positionAt(offset) {
      let line = 1;
      while (line < lines.length && offset > lines[line - 1].length) {
        offset -= lines[line - 1].length + 1;
        line += 1;
      }
      return { lineNumber: line, column: offset + 1 };
    },
    getValueInRange(range) {
      const all = lines.join("\n");
      return all.slice(model.offsetAt({ lineNumber: range.startLineNumber, column: range.startColumn }),
        model.offsetAt({ lineNumber: range.endLineNumber, column: range.endColumn }));
    },
    getValueLengthInRange: (range) => model.getValueInRange(range).length,
    getWordAtPosition(position) {
      const line = lines[position.lineNumber - 1];
      const re = /\w+/g;
      let match;
      while ((match = re.exec(line))) {
        if (match.index + 1 <= position.column && position.column <= match.index + match[0].length + 1) {
          return { word: match[0], startColumn: match.index + 1, endColumn: match.index + match[0].length + 1 };
        }
      }
      return null;
    },
    findMatches(query, range, isRegex, matchCase, wordSeparators, _capture, limit = 999) {
      model.findMatchesCalls += 1;
      const searchRange = range && typeof range === "object" ? range : {
        startLineNumber: 1, startColumn: 1, endLineNumber: lines.length, endColumn: lines[lines.length - 1].length + 1,
      };
      let source = isRegex ? query : escapeRegExp(query);
      if (wordSeparators !== null && wordSeparators !== undefined) source = `\\b${source}\\b`;
      const regex = new RegExp(source, `g${matchCase ? "" : "i"}m`);
      const results = [];
      const push = (startOffset, length) => {
        const start = model.positionAt(startOffset);
        const end = model.positionAt(startOffset + length);
        results.push({ range: { startLineNumber: start.lineNumber, startColumn: start.column, endLineNumber: end.lineNumber, endColumn: end.column } });
      };
      const run = (subject, baseOffset) => {
        regex.lastIndex = 0;
        let match;
        while (results.length < limit && (match = regex.exec(subject))) {
          push(baseOffset + match.index, match[0].length);
          if (match[0].length === 0) regex.lastIndex += 1;
          if (regex.lastIndex > subject.length) break;
        }
      };
      if (isMultilineQuery(query, isRegex)) {
        const startOffset = model.offsetAt({ lineNumber: searchRange.startLineNumber, column: searchRange.startColumn });
        const endOffset = model.offsetAt({ lineNumber: searchRange.endLineNumber, column: searchRange.endColumn });
        run(lines.join("\n").slice(startOffset, endOffset), startOffset);
        return results;
      }
      for (let line = searchRange.startLineNumber; line <= searchRange.endLineNumber && results.length < limit; line += 1) {
        const content = lines[line - 1];
        const from = line === searchRange.startLineNumber ? searchRange.startColumn - 1 : 0;
        const to = line === searchRange.endLineNumber ? searchRange.endColumn - 1 : content.length;
        run(content.slice(from, to), model.offsetAt({ lineNumber: line, column: 1 }) + from);
      }
      return results;
    },
    pushStackElement() {},
    pushEditOperations(_selections, edits) {
      model.pushEditOperationsCalls += 1;
      undoStack.push(lines.join("\n"));
      let all = lines.join("\n");
      const sorted = edits.map((edit) => ({
        start: model.offsetAt({ lineNumber: edit.range.startLineNumber, column: edit.range.startColumn }),
        end: model.offsetAt({ lineNumber: edit.range.endLineNumber, column: edit.range.endColumn }),
        text: edit.text,
      })).sort((left, right) => right.start - left.start);
      for (const edit of sorted) all = all.slice(0, edit.start) + edit.text + all.slice(edit.end);
      lines = all.split("\n");
      versionId += 1;
      return null;
    },
    undo() {
      lines = undoStack.pop().split("\n");
      versionId += 1;
    },
  };
  return model;
}

const immediate = () => new Promise((resolve) => setImmediate(resolve));
const fixedSlices = (lines) => ({ sliceLines: lines, minSliceLines: lines, maxSliceLines: lines, yieldToHost: immediate });
const fullScan = (model, query, isRegex, matchCase = true) => model
  .findMatches(query, null, isRegex, matchCase, null, false, Infinity)
  .map((match) => match.range);

function makeLog(lineCount, lineFor) {
  return Array.from({ length: lineCount }, (_, index) => lineFor(index + 1)).join("\n");
}

// MARK: - 纯函数

test("isMultilineQuery follows Monaco's rule", () => {
  assert.equal(isMultilineQuery("a\nb", false), true);
  assert.equal(isMultilineQuery("a\\nb", false), false);
  assert.equal(isMultilineQuery("a\\nb", true), true);
  assert.equal(isMultilineQuery("a\\rb", true), true);
  assert.equal(isMultilineQuery("\\W+", true), true);
  assert.equal(isMultilineQuery("\\\\n", true), false, "转义的反斜杠后面的 n 不是换行");
  assert.equal(isMultilineQuery("\\s+\\w", true), false);
});

test("adaptive slice size moves toward the target and stays within bounds", () => {
  assert.equal(nextSliceLines(50000, 0), 100000, "耗时为 0 时放大 2 倍");
  assert.equal(nextSliceLines(50000, 8, { targetMs: 16 }), 100000);
  assert.equal(nextSliceLines(50000, 1000, { targetMs: 16 }), 12500, "单步最多缩小到 1/4");
  assert.equal(nextSliceLines(600, 1000), STREAMED_SEARCH_MIN_SLICE_LINES, "不低于下界");
  assert.equal(nextSliceLines(STREAMED_SEARCH_MAX_SLICE_LINES, 1), STREAMED_SEARCH_MAX_SLICE_LINES, "不高于上界");
  assert.equal(nextSliceLines(1000, 16, { targetMs: 16, minLines: 10, maxLines: 5000 }), 1000);
});

test("initial slice shrinks for long lines but keeps the default for short ones", () => {
  const shortLines = { getLineCount: () => 1_000_000, getValueLength: () => 8_000_000 };
  assert.equal(initialSliceLines(shortLines), 50000, "8 字符的短行：取建议值 5 万行");
  const logLines = { getLineCount: () => 1_000_000, getValueLength: () => 80_000_000 };
  assert.equal(initialSliceLines(logLines), 6250, "80 字符的日志行：约 50 万字符");
  const longLines = { getLineCount: () => 1000, getValueLength: () => 100_000_000 };
  assert.equal(initialSliceLines(longLines), STREAMED_SEARCH_MIN_SLICE_LINES, "超长行：不低于下界");
});

test("indexOfRange finds a range by binary search", () => {
  const ranges = [1, 3, 3, 7, 9].map((line, index) => ({
    startLineNumber: line, startColumn: index === 2 ? 5 : 1, endLineNumber: line, endColumn: index === 2 ? 6 : 2,
  }));
  assert.equal(indexOfRange(ranges, ranges[3]), 3);
  assert.equal(indexOfRange(ranges, ranges[2]), 2);
  assert.equal(indexOfRange(ranges, { startLineNumber: 4, startColumn: 1, endLineNumber: 4, endColumn: 2 }), -1);
});

// MARK: - 分片正确性

test("hits on slice boundaries are neither missed nor duplicated", async () => {
  // 每 7 行一片；命中刻意放在片首、片尾、相邻两行。
  const model = createFakeModel(makeLog(100, (line) => (line % 7 === 0 || line % 7 === 1 ? `x HIT ${line} HIT` : `line ${line}`)));
  for (const [query, isRegex] of [["HIT", false], ["^x", true], ["HIT$", true], ["\\d+", true]]) {
    const matcher = createFindMatchesMatcher({ query, isRegex, matchCase: true });
    const result = await scanForward(model, matcher, fixedSlices(7));
    assert.equal(result.status, ScanStatus.complete);
    assert.deepEqual(result.matches, fullScan(model, query, isRegex), `查询 ${query}`);
  }
});

test("multiline matches across slice boundaries are found exactly once", async () => {
  const model = createFakeModel(makeLog(60, (line) => (line % 5 === 0 ? "BEGIN" : line % 5 === 1 ? "END" : `body ${line}`)));
  for (const query of ["BEGIN\\nEND", "N\\nE", "BEGIN\\n[\\s\\S]*?\\nbody", "\\nbody 1\\d\\n"]) {
    const matcher = createFindMatchesMatcher({ query, isRegex: true, matchCase: true });
    assert.equal(matcher.multiline, true);
    const result = await scanForward(model, matcher, { ...fixedSlices(5), overlapLines: 2 });
    assert.deepEqual(result.matches, fullScan(model, query, true), `查询 ${query}`);
  }
});

test("a multiline match spanning fewer lines than the overlap is exact even across several slices", async () => {
  const model = createFakeModel(makeLog(80, (line) => (line === 9 ? "START" : line === 30 ? "STOP" : `filler ${line}`)));
  const query = "START\\n[\\s\\S]*\\nSTOP";
  const matcher = createFindMatchesMatcher({ query, isRegex: true, matchCase: true });
  const result = await scanForward(model, matcher, { ...fixedSlices(5), overlapLines: 32 });
  assert.deepEqual(result.matches, fullScan(model, query, true));
  assert.equal(result.matches[0].endLineNumber, 30);
});

test("a greedy multiline match reaching the end of the overlap widens the overlap instead of being cut", async () => {
  const model = createFakeModel(makeLog(80, (line) => (line === 9 ? "START" : `filler ${line}`)));
  const query = "START\\n[\\s\\S]*";
  const matcher = createFindMatchesMatcher({ query, isRegex: true, matchCase: true });
  const result = await scanForward(model, matcher, { ...fixedSlices(5), overlapLines: 2, maxOverlapLines: 128 });
  assert.deepEqual(result.matches, fullScan(model, query, true));
  assert.equal(result.matches[0].endLineNumber, 80);
});

test("known limit: a multiline match whose tail lies beyond the overlap is not found", async () => {
  // 跨越行数超过重叠行数、且尾部不在重叠区内的命中会漏掉（正则无法从片尾续跑）；默认重叠 1000 行。
  const model = createFakeModel(makeLog(80, (line) => (line === 9 ? "START" : line === 30 ? "STOP" : `filler ${line}`)));
  const matcher = createFindMatchesMatcher({ query: "START\\n[\\s\\S]*\\nSTOP", isRegex: true, matchCase: true });
  const result = await scanForward(model, matcher, { ...fixedSlices(5), overlapLines: 2 });
  assert.deepEqual(result.matches, []);
});

test("zero-length regex matches terminate and match a full scan", async () => {
  const model = createFakeModel(makeLog(50, (line) => (line % 3 === 0 ? "" : `ab ${line}`)));
  for (const query of ["^", "$", "\\b", "x*", "^(?=a)", "(?:)"]) {
    const matcher = createFindMatchesMatcher({ query, isRegex: true, matchCase: true });
    const result = await scanForward(model, matcher, fixedSlices(4));
    assert.deepEqual(result.matches, fullScan(model, query, true), `查询 ${query}`);
  }
  // 多行的零长度匹配：下一片从上一条命中的终点开始，不会重复也不会卡住。
  const multiline = createFindMatchesMatcher({ query: "(?=\\n)", isRegex: true, matchCase: true });
  const result = await scanForward(model, multiline, { ...fixedSlices(4), overlapLines: 1 });
  assert.deepEqual(result.matches, fullScan(model, "(?=\\n)", true));
});

test("the limit stops the scan early and keeps the first matches in order", async () => {
  const model = createFakeModel(makeLog(1000, (line) => `INFO ${line} INFO`));
  const matcher = createFindMatchesMatcher({ query: "INFO", isRegex: false, matchCase: true });
  const result = await scanForward(model, matcher, { ...fixedSlices(50), limit: 101 });
  assert.equal(result.status, ScanStatus.limit);
  assert.equal(result.matches.length, 101);
  assert.deepEqual(result.matches, fullScan(model, "INFO", false).slice(0, 101));
  assert.ok(result.stats.slices <= 2, "达到上限即停，不扫全文");
});

test("cancellation stops at the next slice boundary", async () => {
  const model = createFakeModel(makeLog(1000, (line) => `row ${line}`));
  const matcher = createFindMatchesMatcher({ query: "row", isRegex: false, matchCase: true });
  let cancelled = false;
  let progressCalls = 0;
  const result = await scanForward(model, matcher, {
    ...fixedSlices(100),
    isCancelled: () => cancelled,
    onProgress: () => { progressCalls += 1; cancelled = true; },
  });
  assert.equal(result.status, ScanStatus.cancelled);
  assert.equal(progressCalls, 1);
  assert.equal(result.stats.slices, 1);
});

test("progress reports scanned lines monotonically up to the total", async () => {
  const model = createFakeModel(makeLog(1000, (line) => `row ${line}`));
  const matcher = createFindMatchesMatcher({ query: "row 5", isRegex: false, matchCase: true });
  const reports = [];
  await scanForward(model, matcher, { ...fixedSlices(300), onProgress: (scanned, total) => reports.push([scanned, total]) });
  assert.deepEqual(reports, [[300, 1000], [600, 1000], [900, 1000], [1000, 1000]]);
});

test("an edit between slices aborts with modelChanged", async () => {
  const model = createFakeModel(makeLog(1000, (line) => `row ${line}`));
  const matcher = createFindMatchesMatcher({ query: "row", isRegex: false, matchCase: true });
  const result = await scanForward(model, matcher, {
    ...fixedSlices(100),
    yieldToHost: async () => { await immediate(); model.bumpVersion(); },
  });
  assert.equal(result.status, ScanStatus.modelChanged);
  assert.equal(result.stats.slices, 1);
});

test("a disposed model aborts the scan", async () => {
  const model = createFakeModel(makeLog(1000, (line) => `row ${line}`));
  const matcher = createFindMatchesMatcher({ query: "row", isRegex: false, matchCase: true });
  const result = await scanForward(model, matcher, {
    ...fixedSlices(100),
    yieldToHost: async () => { await immediate(); model.dispose(); },
  });
  assert.equal(result.status, ScanStatus.disposed);
});

test("forward scans from the middle of a line keep line anchors correct", async () => {
  const model = createFakeModel(["foo foo", "foo"].join("\n"));
  const matcher = createFindMatchesMatcher({ query: "^foo", isRegex: true, matchCase: true });
  const result = await scanForward(model, matcher, { ...fixedSlices(5), from: { lineNumber: 1, column: 4 } });
  // 第 1 行第 5 列的 foo 不在行首，不应被当成 ^foo。
  assert.deepEqual(result.matches, [{ startLineNumber: 2, startColumn: 1, endLineNumber: 2, endColumn: 4 }]);
});

test("backward scan finds the last match before a position, slice by slice", async () => {
  const model = createFakeModel(makeLog(500, (line) => (line % 97 === 0 ? `ERR ${line} ERR` : `ok ${line}`)));
  const matcher = createFindMatchesMatcher({ query: "ERR", isRegex: false, matchCase: true });
  const before = { lineNumber: 291, column: 1 };
  const result = await scanBackward(model, matcher, { ...fixedSlices(20), before });
  // 第 291 行行首的 ERR 起点等于 before，不算；之前最后一条是第 194 行的第二个 ERR。
  assert.deepEqual(result.match, { startLineNumber: 194, startColumn: 9, endLineNumber: 194, endColumn: 12 });
  const none = await scanBackward(model, matcher, { ...fixedSlices(20), before: { lineNumber: 97, column: 1 } });
  assert.equal(none.match, null);
});

test("the line matcher scans line by line within the range", async () => {
  const model = createFakeModel(makeLog(40, (line) => (line % 10 === 0 ? `alpha beta ${line}` : `alpha ${line}`)));
  const matcher = createLineMatcher((text, lineNumber) => (text.includes("beta") ? {
    startLineNumber: lineNumber, startColumn: 1, endLineNumber: lineNumber, endColumn: 6,
  } : null));
  const result = await scanForward(model, matcher, fixedSlices(7));
  assert.deepEqual(result.matches.map((range) => range.startLineNumber), [10, 20, 30, 40]);
});

// MARK: - 会话（经 searchEngine 接入，流式模型走分片路径）

function createHarness(text, { sliceLines = 10, maxMatches, selection = null, ...extra } = {}) {
  const model = createFakeModel(text);
  model.streamed = true;
  const posted = [];
  let currentSelection = selection || { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 };
  let selections = null;
  const editor = {
    getModel: () => model,
    getSelection: () => currentSelection,
    setSelection: (range) => { currentSelection = { ...range }; },
    setSelections: (value) => { selections = value; },
    revealRangeInCenter() {},
    focus() {},
    deltaDecorations: () => [],
  };
  const engine = createSearchEngine(editor, (type, payload) => posted.push({ type, payload }), {
    streamedSearch: {
      ...fixedSlices(sliceLines),
      previewDebounceMs: 0,
      ...(maxMatches ? { maxMatches } : {}),
      ...extra,
    },
  });
  return {
    model,
    engine,
    posted,
    editor,
    selection: () => currentSelection,
    selections: () => selections,
    setSelection: (range) => { currentSelection = range; },
    dispose: () => engine.dispose(),
    async waitFor(type, predicate = () => true) {
      for (let attempt = 0; attempt < 5000; attempt += 1) {
        const found = posted.find((message) => message.type === type && predicate(message.payload));
        if (found) return found.payload;
        await immediate();
      }
      throw new Error(`timed out waiting for ${type}: ${JSON.stringify(posted.map((message) => message.type))}`);
    },
  };
}

const query = (text, extra = {}) => ({ query: text, replaceText: "", isRegex: false, matchCase: true, ...extra });

test("collect truncates at the limit and reports limitReached", async (t) => {
  const harness = createHarness(makeLog(300, (line) => `INFO ${line}`), { maxMatches: 50 });
  t.after(harness.dispose);
  harness.engine.collect(query("INFO"));
  const rows = await harness.waitFor("searchMatches");
  assert.equal(rows.totalMatches, 50);
  assert.equal(rows.matches.length, 50);
  assert.equal(rows.isTruncated, true);
  assert.equal(rows.limitReached, true);
  assert.equal(rows.isStreamed, true);
  assert.equal(rows.matches[49].lineNumber, 50);
  const result = harness.posted.find((message) => message.type === "searchResult").payload;
  assert.equal(result.isTruncated, true);
  assert.equal(result.totalMatches, 50);
});

test("collect previews very long lines around the hit only", async (t) => {
  const longLine = `${"a".repeat(5000)}NEEDLE${"b".repeat(5000)}`;
  const harness = createHarness(["short NEEDLE", longLine].join("\n"));
  t.after(harness.dispose);
  harness.engine.collect(query("NEEDLE"));
  const rows = await harness.waitFor("searchMatches");
  assert.equal(rows.matches[0].lineText, "short NEEDLE");
  assert.equal(rows.matches[0].previewColumnOffset, undefined);
  const row = rows.matches[1];
  assert.ok(row.lineText.length <= 1002);
  assert.equal(row.startColumn, 5001);
  const highlightStart = row.startColumn - 1 - row.previewColumnOffset;
  assert.equal(row.lineText.slice(highlightStart, highlightStart + 6), "NEEDLE");
});

test("cancelling a running search posts nothing further", async (t) => {
  const harness = createHarness(makeLog(2000, (line) => `row ${line}`));
  t.after(harness.dispose);
  harness.engine.collect(query("row"));
  await immediate();
  harness.engine.cancel({});
  for (let index = 0; index < 400; index += 1) await immediate();
  assert.deepEqual(harness.posted.filter((message) => message.type !== "searchProgress"), []);
});

test("a new search supersedes the running one silently", async (t) => {
  const harness = createHarness(makeLog(2000, (line) => `row ${line}`));
  t.after(harness.dispose);
  harness.engine.collect(query("row"));
  await immediate();
  harness.engine.collect(query("row 1999"));
  const rows = await harness.waitFor("searchMatches");
  assert.equal(rows.totalMatches, 1);
  for (let index = 0; index < 400; index += 1) await immediate();
  assert.equal(harness.posted.filter((message) => message.type === "searchMatches").length, 1);
});

test("closing the panel cancels navigation but not find-all", async (t) => {
  const harness = createHarness(makeLog(2000, (line) => `row ${line}`));
  t.after(harness.dispose);
  harness.engine.collect(query("row 1999"));
  await immediate();
  harness.engine.clearDecorations();
  const rows = await harness.waitFor("searchMatches");
  assert.equal(rows.totalMatches, 1);
});

test("an edit during the search restarts it and reports the fresh result", async (t) => {
  const harness = createHarness(makeLog(300, (line) => `row ${line}`));
  t.after(harness.dispose);
  harness.engine.collect(query("EDITED"));
  await immediate();
  harness.model.pushEditOperations([], [{ range: { startLineNumber: 250, startColumn: 1, endLineNumber: 250, endColumn: 1 }, text: "EDITED " }]);
  const rows = await harness.waitFor("searchMatches");
  assert.equal(rows.totalMatches, 1);
  assert.equal(rows.matches[0].lineNumber, 250);
});

test("find next starts at the cursor, stops at the first hit and wraps around", async (t) => {
  const harness = createHarness(makeLog(500, (line) => (line === 50 || line === 400 ? `hit ${line}` : `row ${line}`)));
  t.after(harness.dispose);
  harness.setSelection({ startLineNumber: 200, startColumn: 1, endLineNumber: 200, endColumn: 1 });
  harness.engine.findNext(query("hit"));
  await harness.waitFor("searchResult");
  assert.equal(harness.selection().startLineNumber, 400);
  const callsAfterFirst = harness.model.findMatchesCalls;
  assert.ok(callsAfterFirst < 50, "找到即停，不扫全文");

  harness.posted.length = 0;
  harness.engine.findNext(query("hit"));
  await harness.waitFor("searchResult");
  assert.equal(harness.selection().startLineNumber, 50, "到文件尾后从头回绕");

  harness.posted.length = 0;
  harness.engine.findPrevious(query("hit"));
  await harness.waitFor("searchResult");
  assert.equal(harness.selection().startLineNumber, 400, "到文件头后从尾回绕");

  harness.posted.length = 0;
  harness.engine.findPrevious(query("hit"));
  const result = await harness.waitFor("searchResult");
  assert.equal(harness.selection().startLineNumber, 50);
  assert.equal(result.isStreamed, true);
  assert.equal(result.totalIsKnown, false, "没有完整扫描时不知道总数");
});

test("find next with a single match wraps onto itself and a missing match reports zero", async (t) => {
  const harness = createHarness(makeLog(100, (line) => (line === 10 ? "only here" : `row ${line}`)));
  t.after(harness.dispose);
  harness.engine.findNext(query("only"));
  await harness.waitFor("searchResult");
  harness.posted.length = 0;
  harness.engine.findNext(query("only"));
  await harness.waitFor("searchResult");
  assert.equal(harness.selection().startLineNumber, 10);

  harness.posted.length = 0;
  harness.engine.findNext(query("absent"));
  const result = await harness.waitFor("searchResult");
  assert.equal(result.totalMatches, 0);
  assert.equal(result.totalIsKnown, true);
});

test("preview counts matches and reveals the first one", async (t) => {
  const harness = createHarness(makeLog(300, (line) => (line % 30 === 0 ? `warn ${line}` : `row ${line}`)));
  t.after(harness.dispose);
  harness.engine.preview(query("warn"));
  const result = await harness.waitFor("searchResult");
  assert.deepEqual([result.action, result.totalMatches, result.currentMatch, result.isTruncated], ["preview", 10, 1, false]);
  assert.equal(harness.selection().startLineNumber, 30);
  // 预览之后的查找下一个能给出「第几个 / 共几个」。
  harness.posted.length = 0;
  harness.engine.findNext(query("warn"));
  const next = await harness.waitFor("searchResult");
  assert.deepEqual([next.currentMatch, next.totalMatches, next.totalIsKnown], [2, 10, true]);
});

test("replace all rejects the whole operation over the limit", async (t) => {
  const harness = createHarness(makeLog(300, (line) => `INFO ${line}`), { maxMatches: 100 });
  t.after(harness.dispose);
  const before = harness.model.getText();
  harness.engine.replaceAll(query("INFO", { replaceText: "X" }));
  const result = await harness.waitFor("searchResult");
  assert.equal(result.outcome, "tooManyMatches");
  assert.equal(result.replacedCount, 0);
  assert.equal(harness.model.getText(), before);
  assert.equal(harness.model.pushEditOperationsCalls, 0);
});

test("replace all applies one edit batch with regex capture groups", async (t) => {
  const harness = createHarness(makeLog(300, (line) => `id=${line} INFO`), { maxMatches: 1000 });
  t.after(harness.dispose);
  harness.engine.replaceAll(query("id=(\\d+)", { isRegex: true, replaceText: "ID<$1>", usesRegexReplacement: true }));
  const result = await harness.waitFor("searchResult");
  assert.equal(result.replacedCount, 300);
  assert.equal(harness.model.pushEditOperationsCalls, 1, "单次 pushEditOperations = 单个撤销步");
  assert.equal(harness.model.getLineContent(1), "ID<1> INFO");
  assert.equal(harness.model.getLineContent(300), "ID<300> INFO");
  harness.model.undo();
  assert.equal(harness.model.getLineContent(300), "id=300 INFO");
});

test("replace all with zero-length matches inserts once per match", async (t) => {
  const harness = createHarness(makeLog(30, (line) => `row ${line}`));
  t.after(harness.dispose);
  harness.engine.replaceAll(query("^", { isRegex: true, replaceText: "> ", usesRegexReplacement: true }));
  const result = await harness.waitFor("searchResult");
  assert.equal(result.replacedCount, 30);
  assert.equal(harness.model.getLineContent(1), "> row 1");
  assert.equal(harness.model.getLineContent(30), "> row 30");
});

test("replace one replaces the selected match and moves to the next", async (t) => {
  const harness = createHarness(makeLog(100, (line) => (line % 20 === 0 ? `cat ${line}` : `row ${line}`)));
  t.after(harness.dispose);
  harness.engine.findNext(query("cat"));
  await harness.waitFor("searchResult");
  harness.posted.length = 0;
  harness.engine.replaceOne(query("cat", { replaceText: "dog" }));
  const result = await harness.waitFor("searchResult");
  assert.equal(result.replacedCount, 1);
  assert.equal(harness.model.getLineContent(20), "dog 20");
  assert.equal(harness.selection().startLineNumber, 40);
});

test("multi-keyword line mode runs sliced", async (t) => {
  const harness = createHarness(makeLog(200, (line) => (line % 50 === 0 ? `alpha x beta ${line}` : `alpha ${line}`)));
  t.after(harness.dispose);
  harness.engine.collect({ query: "beta alpha", mode: "multiKeywordLine", matchCase: true });
  const rows = await harness.waitFor("searchMatches");
  assert.deepEqual(rows.matches.map((row) => row.lineNumber), [50, 100, 150, 200]);
  assert.equal(rows.isStreamed, true);
});

test("select all occurrences is capped on streamed models", async (t) => {
  const harness = createHarness(makeLog(100, (line) => `word ${line}`), { selectAllMaxMatches: 50 });
  t.after(harness.dispose);
  harness.engine.selectAllOccurrences();
  const rejection = await harness.waitFor("searchError");
  assert.equal(rejection.localizationKey, "app.error.largeFileAction");
  assert.equal(harness.selections(), null);

  const small = createHarness(makeLog(100, (line) => (line % 10 === 0 ? `rare ${line}` : `word ${line}`)), {
    selectAllMaxMatches: 50,
    selection: { startLineNumber: 20, startColumn: 2, endLineNumber: 20, endColumn: 2 },
  });
  t.after(small.dispose);
  small.engine.selectAllOccurrences();
  await small.waitFor("searchProgress", (payload) => payload.finished === true);
  const selections = small.selections();
  assert.equal(selections.length, 10);
  assert.equal(selections[0].selectionStartLineNumber, 20, "原选区为主光标");
});
