// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/markdown/quickActions.test.js.
// Original behavior tests preserved; only the already migrated parser import changes.
import test from "node:test";
import assert from "node:assert/strict";
import { buildMarkdownIndex } from "../../markdownPreview/core/astIndex.js";
import {
  markdownQuickActionForPosition,
  markdownSelectionMenuForSelection,
} from "./quickActions.js";

test("offers a table edit quick action inside Markdown tables", () => {
  const source = "| Name | Value |\n| --- | --- |\n| A | B |";
  const { blocks } = buildMarkdownIndex(source);
  const quickAction = markdownQuickActionForPosition({
    source,
    blocks,
    line: 2,
    column: 4,
    languages: ["zh-CN"],
  });

  assert.equal(quickAction?.id, "table.resize");
  assert.equal(quickAction?.label, "调整表格...");
  assert.equal(quickAction?.block.type, "table");
  assert.equal(quickAction?.marker, "TBL");
});

test("offers a link edit quick action when the cursor is inside a Markdown link", () => {
  const source = "Open [Docs](https://example.com) now";
  const { blocks } = buildMarkdownIndex(source);
  const quickAction = markdownQuickActionForPosition({
    source,
    blocks,
    line: 1,
    column: 8,
  });

  assert.equal(quickAction?.id, "link.edit");
  assert.equal(quickAction?.block.type, "paragraph");
});

test("offers an image edit quick action on standalone Markdown image lines", () => {
  const source = "![Cover](images/cover.png)";
  const { blocks } = buildMarkdownIndex(source);
  const quickAction = markdownQuickActionForPosition({
    source,
    blocks,
    line: 1,
    column: 3,
  });

  assert.equal(quickAction?.id, "image.edit");
  assert.equal(quickAction?.block.type, "image");
  assert.equal(quickAction?.marker, "IMG");
});

test("does not show a quick action for plain paragraph text", () => {
  const source = "Just a paragraph";
  const { blocks } = buildMarkdownIndex(source);

  assert.equal(markdownQuickActionForPosition({ source, blocks, line: 1, column: 5 }), null);
});

test("offers inline Markdown actions for a partial text selection", () => {
  const source = "Make this phrase stronger";
  const { blocks } = buildMarkdownIndex(source);
  const menu = markdownSelectionMenuForSelection({
    source,
    blocks,
    selection: {
      startLineNumber: 1,
      startColumn: 6,
      endLineNumber: 1,
      endColumn: 17,
    },
  });

  assert.equal(menu?.kind, "inline");
  assert.deepEqual(menu?.actions.map((action) => action.id), [
    "inline.bold",
    "inline.italic",
    "link.insert",
  ]);
  assert.deepEqual(menu?.actions.map((action) => action.compactLabel), ["B", "I", "LINK"]);
});

test("offers block Markdown actions for a whole-line selection", () => {
  const source = "Turn me into structure\nNext paragraph";
  const { blocks } = buildMarkdownIndex(source);
  const menu = markdownSelectionMenuForSelection({
    source,
    blocks,
    selection: {
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: 2,
      endColumn: 1,
    },
    languages: ["zh-CN"],
  });

  assert.equal(menu?.kind, "block");
  assert.deepEqual(menu?.actions.map((action) => action.id), [
    "heading.set.1",
    "heading.set.2",
    "heading.set.3",
    "quote.toggle",
    "list.unordered",
    "list.ordered",
    "list.task",
    "inline.bold",
    "inline.italic",
  ]);
  assert.deepEqual(menu?.actions.map((action) => action.compactLabel), [
    "H1",
    "H2",
    "H3",
    ">",
    "-",
    "1.",
    "[ ]",
    "B",
    "I",
  ]);
});

test("does not show a selection menu inside Markdown tables or existing links", () => {
  const source = [
    "Read [Docs](https://example.com)",
    "",
    "| Name | Value |",
    "| --- | --- |",
    "| A | B |",
  ].join("\n");
  const { blocks } = buildMarkdownIndex(source);

  assert.equal(markdownSelectionMenuForSelection({
    source,
    blocks,
    selection: {
      startLineNumber: 1,
      startColumn: 8,
      endLineNumber: 1,
      endColumn: 12,
    },
  }), null);

  assert.equal(markdownSelectionMenuForSelection({
    source,
    blocks,
    selection: {
      startLineNumber: 3,
      startColumn: 1,
      endLineNumber: 4,
      endColumn: 1,
    },
  }), null);
});
