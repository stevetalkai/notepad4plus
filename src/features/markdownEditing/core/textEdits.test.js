// Adaptation checks for the fixed-main text editing API after splitting modules.
// These complement the unchanged actions/quickActions behavior tests.
import test from "node:test";
import assert from "node:assert/strict";
import {
  applyMarkdownActionToLines,
  applyMarkdownActionToText,
  markdownTableDimensionsForBlock,
} from "./index.js";

test("Markdown inline edits keep UTF-16 offsets and apply multiple ranges without shifting later selections", () => {
  const block = { type: "paragraph", startLine: 1, endLine: 1 };
  const ranges = [
    { startOffset: 3, endOffset: 6 },
    { startOffset: 9, endOffset: 12 },
  ];
  const source = "😀 one / two";
  const modified = applyMarkdownActionToText(source, block, "inline.bold", { textRanges: ranges });

  assert.equal(modified, "😀 **one** / **two**");
  assert.deepEqual(ranges, [
    { startOffset: 3, endOffset: 6 },
    { startOffset: 9, endOffset: 12 },
  ]);
  assert.equal(applyMarkdownActionToText(modified, block, "inline.bold", {
    textRanges: [{ startOffset: 3, endOffset: 10 }, { startOffset: 13, endOffset: 20 }],
  }), source);
});

test("Markdown selected line edits retain CRLF and skip blank lines with reversed range endpoints", () => {
  const block = { type: "paragraph", startLine: 1, endLine: 3 };
  const options = { selectionLineRange: { startLine: 3, endLine: 1 } };
  assert.equal(
    applyMarkdownActionToText("First\r\n\r\nSecond", block, "list.ordered", options),
    "1. First\r\n\r\n2. Second"
  );
  const lines = ["First", "", "Second"];
  assert.equal(applyMarkdownActionToLines(lines, block, "quote.toggle", options), true);
  assert.deepEqual(lines, ["> First", "", "> Second"]);
  assert.equal(applyMarkdownActionToLines(lines, block, "quote.toggle", options), true);
  assert.deepEqual(lines, ["First", "", "Second"]);
});

test("Markdown table dialog limits remain twenty data rows and ten columns with escaped cells", () => {
  const empty = { type: "empty", startLine: 1, endLine: 1 };
  const output = applyMarkdownActionToText("", empty, "table.insert", {
    tableRows: 99,
    tableColumns: 99,
    tableCells: [["中文", "A | B", "Line\r\nbreak"]],
    tableAlignments: ["left", "center", "right"],
  });
  const lines = output.split("\n");
  assert.equal(lines.length, 22);
  assert.equal(lines[0], "| 中文 | A \\| B | Line break | Column 4 | Column 5 | Column 6 | Column 7 | Column 8 | Column 9 | Column 10 |");
  const dimensions = markdownTableDimensionsForBlock(output, {
    type: "table", startLine: 1, endLine: 22,
  });
  assert.equal(dimensions.rows, 20);
  assert.equal(dimensions.columns, 10);
  assert.deepEqual(dimensions.alignments.slice(0, 3), ["left", "center", "right"]);
  assert.equal(dimensions.cells[0][1], "A | B");

  const minimum = applyMarkdownActionToText("", empty, "table.insert", {
    tableRows: -1, tableColumns: -1,
  });
  assert.equal(minimum, "| Column 1 |\n| --- |\n|  |");
});
