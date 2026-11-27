// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/markdown/actions.test.js.
// Original behavior tests preserved; only the already migrated parser import changes.
import test from "node:test";
import assert from "node:assert/strict";
import { buildMarkdownIndex, findMarkdownBlockAtLine } from "../../markdownPreview/core/astIndex.js";
import {
  actionsForMarkdownBlock,
  applyMarkdownActionToText,
  markdownLinkAtColumn,
  markdownMarkerForBlock,
  markdownTableDimensionsForBlock,
} from "./actions.js";

test("offers heading actions and updates heading depth locally", () => {
  const source = "## Title\n\nBody";
  const { blocks } = buildMarkdownIndex(source);
  const heading = findMarkdownBlockAtLine(blocks, 1);

  assert.equal(markdownMarkerForBlock(heading), "H2");
  assert.equal(actionsForMarkdownBlock(heading).some((action) => action.id === "heading.set.3"), true);
  assert.equal(actionsForMarkdownBlock(heading).some((action) => action.id === "document.inspect"), true);
  assert.equal(applyMarkdownActionToText(source, heading, "heading.set.3"), "### Title\n\nBody");
  assert.equal(applyMarkdownActionToText(source, heading, "heading.up"), "# Title\n\nBody");
});

test("toggles task list markers", () => {
  const source = "- [ ] Ship preview\n- [x] Done";
  const { blocks } = buildMarkdownIndex(source);
  const list = findMarkdownBlockAtLine(blocks, 1);

  assert.equal(actionsForMarkdownBlock(list, "- [ ] Ship preview").some((action) => action.id === "task.toggle"), true);
  assert.equal(applyMarkdownActionToText(source, { ...list, startLine: 1 }, "task.toggle"), "- [x] Ship preview\n- [x] Done");
  assert.equal(applyMarkdownActionToText(source, { ...list, startLine: 2 }, "task.toggle"), "- [ ] Ship preview\n- [ ] Done");
});

test("wraps selected Markdown text as bold and italic", () => {
  const source = "Hello Markdown";
  const { blocks } = buildMarkdownIndex(source);
  const paragraph = findMarkdownBlockAtLine(blocks, 1);

  assert.equal(
    applyMarkdownActionToText(source, paragraph, "inline.bold", {
      textRanges: [{ startOffset: 6, endOffset: 14 }],
    }),
    "Hello **Markdown**"
  );
  assert.equal(
    applyMarkdownActionToText(source, paragraph, "inline.italic", {
      cursorLine: 1,
    }),
    "*Hello Markdown*"
  );
});

test("converts selected lines to quote and list variants", () => {
  const source = "First\nSecond";
  const { blocks } = buildMarkdownIndex(source);
  const paragraph = findMarkdownBlockAtLine(blocks, 1);

  assert.equal(
    applyMarkdownActionToText(source, paragraph, "quote.toggle", {
      selectionLineRange: { startLine: 1, endLine: 2 },
    }),
    "> First\n> Second"
  );
  assert.equal(
    applyMarkdownActionToText(source, paragraph, "list.task", {
      selectionLineRange: { startLine: 1, endLine: 2 },
    }),
    "- [ ] First\n- [ ] Second"
  );
});

test("turns a paragraph line into a heading and inserts a table", () => {
  const source = "Title\n\nBody";
  const { blocks } = buildMarkdownIndex(source);
  const paragraph = findMarkdownBlockAtLine(blocks, 1);

  assert.equal(applyMarkdownActionToText(source, paragraph, "heading.set.2"), "## Title\n\nBody");
  assert.equal(
    applyMarkdownActionToText(source, paragraph, "table.insert", { cursorLine: 1 }),
    "Title\n\n| Column 1 | Column 2 |\n| --- | --- |\n| Cell | Cell |\n\nBody"
  );
});

test("inserts Markdown links from selected text and edits existing links", () => {
  const source = "Read Sina today";
  const { blocks } = buildMarkdownIndex(source);
  const paragraph = findMarkdownBlockAtLine(blocks, 1);

  assert.equal(actionsForMarkdownBlock(paragraph, source).some((action) => action.id === "link.insert"), true);
  assert.equal(
    applyMarkdownActionToText(source, paragraph, "link.insert", {
      linkTitle: "Sina",
      linkURL: "https://sina.cn",
      textRanges: [{ startOffset: 5, endOffset: 9 }],
    }),
    "Read [Sina](https://sina.cn) today"
  );

  const linked = "Read [Sina](https://sina.cn) today";
  assert.equal(actionsForMarkdownBlock(paragraph, linked, { column: 9 }).some((action) => action.id === "link.edit"), true);
  assert.equal(
    applyMarkdownActionToText(linked, paragraph, "link.edit", {
      cursorLine: 1,
      cursorColumn: 9,
      linkTitle: "新浪网",
      linkURL: "https://sina.cn",
    }),
    "Read [新浪网](https://sina.cn) today"
  );
});

test("edits Markdown links whose URL contains balanced parentheses", () => {
  const source = "Read [Wiki](https://en.wikipedia.org/wiki/Foo_(bar)) today";
  const { blocks } = buildMarkdownIndex(source);
  const paragraph = findMarkdownBlockAtLine(blocks, 1);

  assert.deepEqual(markdownLinkAtColumn(source, 15), {
    start: 5,
    end: 52,
    title: "Wiki",
    url: "https://en.wikipedia.org/wiki/Foo_(bar)",
    markdown: "[Wiki](https://en.wikipedia.org/wiki/Foo_(bar))",
  });
  assert.equal(
    applyMarkdownActionToText(source, paragraph, "link.edit", {
      cursorLine: 1,
      cursorColumn: 15,
      linkTitle: "Wiki2",
      linkURL: "https://example.com/x",
    }),
    "Read [Wiki2](https://example.com/x) today"
  );
});

test("inserts fenced code blocks and horizontal rules", () => {
  const source = "Before\n\nAfter";
  const blank = { type: "empty", startLine: 2, endLine: 2 };

  assert.equal(actionsForMarkdownBlock(blank, "").some((action) => action.id === "code.insertBlock"), true);
  assert.equal(actionsForMarkdownBlock(blank, "").some((action) => action.id === "thematicBreak.insert"), true);
  assert.equal(
    applyMarkdownActionToText(source, blank, "code.insertBlock", {
      cursorLine: 2,
      codeLanguage: "js",
    }),
    "Before\n\n```js\n\n```\n\nAfter"
  );
  assert.equal(
    applyMarkdownActionToText(source, blank, "thematicBreak.insert", { cursorLine: 2 }),
    "Before\n\n---\n\nAfter"
  );
});

test("supports Markdown insert actions on a blank line", () => {
  const source = "Before\n\nAfter";
  const blank = { type: "empty", startLine: 2, endLine: 2 };

  assert.equal(markdownMarkerForBlock(blank), "INS");
  assert.equal(actionsForMarkdownBlock(blank, "").some((action) => action.id === "table.insert"), true);
  assert.equal(actionsForMarkdownBlock(blank, "").some((action) => action.id === "image.insert"), true);
  assert.equal(actionsForMarkdownBlock(blank, "").some((action) => action.id === "image.insertHosted"), true);
  assert.equal(actionsForMarkdownBlock(blank, "").some((action) => action.id === "image.uploadLocal"), true);
  assert.equal(actionsForMarkdownBlock(blank, "").some((action) => action.id === "ai.humanize"), true);
  assert.equal(actionsForMarkdownBlock(blank, "").some((action) => action.id === "image.cleanupUnused"), true);
  assert.equal(applyMarkdownActionToText(source, blank, "heading.set.2"), "Before\n## \nAfter");
  assert.equal(applyMarkdownActionToText(source, blank, "list.task"), "Before\n- [ ] \nAfter");
  assert.equal(
    applyMarkdownActionToText(source, blank, "table.insert", { cursorLine: 2 }),
    "Before\n\n| Column 1 | Column 2 |\n| --- | --- |\n| Cell | Cell |\n\nAfter"
  );
});

test("inserts Markdown tables with requested data rows and columns", () => {
  const source = "Before\n\nAfter";
  const blank = { type: "empty", startLine: 2, endLine: 2 };

  assert.equal(
    applyMarkdownActionToText(source, blank, "table.insert", {
      cursorLine: 2,
      tableRows: 2,
      tableColumns: 3,
    }),
    "Before\n\n| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n\nAfter"
  );
});

test("inserts Markdown tables with edited cell content", () => {
  const source = "Before\n\nAfter";
  const blank = { type: "empty", startLine: 2, endLine: 2 };

  assert.equal(
    applyMarkdownActionToText(source, blank, "table.insert", {
      cursorLine: 2,
      tableRows: 2,
      tableColumns: 2,
      tableCells: [
        ["Name", "Notes"],
        ["Ann", "Uses | pipe"],
        ["Bob", "Line\nbreak"],
      ],
    }),
    "Before\n\n| Name | Notes |\n| --- | --- |\n| Ann | Uses \\| pipe |\n| Bob | Line break |\n\nAfter"
  );
});

test("inserts Markdown tables with requested column alignments", () => {
  const source = "Before\n\nAfter";
  const blank = { type: "empty", startLine: 2, endLine: 2 };

  assert.equal(
    applyMarkdownActionToText(source, blank, "table.insert", {
      cursorLine: 2,
      tableRows: 1,
      tableColumns: 3,
      tableCells: [
        ["Name", "Score", "Notes"],
        ["Ann", "90", "OK"],
      ],
      tableAlignments: ["left", "center", "right"],
    }),
    "Before\n\n| Name | Score | Notes |\n| :--- | :---: | ---: |\n| Ann | 90 | OK |\n\nAfter"
  );
});

test("offers edit action when the context line is a Markdown image", () => {
  const source = "Before\n\n![Cover](images/cover.png)\n\nAfter";
  const { blocks } = buildMarkdownIndex(source);
  const image = findMarkdownBlockAtLine(blocks, 3);
  const actions = actionsForMarkdownBlock(image, "![Cover](images/cover.png)");

  assert.equal(image.type, "image");
  assert.equal(actions.some((action) => action.id === "image.edit"), true);
});

test("offers local source restore only for hosted Markdown images", () => {
  const hostedSource = "![Cover](https://cdn.example.com/cover.png)";
  const localSource = "![Cover](images/cover.png)";
  const hostedImage = findMarkdownBlockAtLine(buildMarkdownIndex(hostedSource).blocks, 1);
  const localImage = findMarkdownBlockAtLine(buildMarkdownIndex(localSource).blocks, 1);

  assert.equal(
    actionsForMarkdownBlock(hostedImage, hostedSource, { languages: ["zh-CN"] })
      .find((action) => action.id === "image.restoreLocal")?.label,
    "使用本地图片替换"
  );
  assert.equal(
    actionsForMarkdownBlock(localImage, localSource)
      .some((action) => action.id === "image.restoreLocal"),
    false
  );
});

test("localizes Markdown context actions by language", () => {
  const blank = { type: "empty", startLine: 2, endLine: 2 };
  const russianActions = actionsForMarkdownBlock(blank, "", { languages: ["ru-RU"] });
  const chineseActions = actionsForMarkdownBlock(blank, "", { languages: ["zh-CN"] });

  assert.equal(
    russianActions.find((action) => action.id === "document.exportDocx")?.label,
    "Экспортировать как DOCX..."
  );
  assert.equal(
    chineseActions.find((action) => action.id === "document.exportDocx")?.label,
    "导出知乎、小红书DOCX"
  );
  assert.equal(
    chineseActions.find((action) => action.id === "image.uploadLocal")?.label,
    "通过 PicGo 上传并替换本地图片..."
  );
});

test("offers cleanup action inside fenced code blocks", () => {
  const code = { type: "code", startLine: 1, endLine: 3 };

  assert.equal(actionsForMarkdownBlock(code, "```js").some((action) => action.id === "image.cleanupUnused"), true);
  assert.equal(actionsForMarkdownBlock(code, "```js").some((action) => action.id === "ai.humanize"), false);
});

test("offers common fenced code block language actions", () => {
  const code = { type: "code", startLine: 1, endLine: 3 };
  const source = "```js\nconsole.log('hi')\n```";
  const languageActions = actionsForMarkdownBlock(code, "```js").filter((action) => (
    action.id.startsWith("code.language.")
  ));

  assert.deepEqual(languageActions.map((action) => action.id), [
    "code.language.plaintext",
    "code.language.markdown",
    "code.language.javascript",
    "code.language.typescript",
    "code.language.json",
    "code.language.html",
    "code.language.css",
    "code.language.bash",
    "code.language.python",
    "code.language.swift",
    "code.language.sql",
    "code.language.mermaid",
  ]);
  assert.equal(
    actionsForMarkdownBlock(code, "```js", { languages: ["zh-CN"] })
      .find((action) => action.id === "code.language.python")?.label,
    "语言设为 python"
  );
  assert.equal(
    applyMarkdownActionToText(source, code, "code.language.python"),
    "```python\nconsole.log('hi')\n```"
  );
});

test("formats Markdown tables without replacing the whole document", () => {
  const source = "Before\n\n| A | Longer |\n|:--|--:|\n| 1 | 2 |\n\nAfter";
  const { blocks } = buildMarkdownIndex(source);
  const table = blocks.find((block) => block.type === "table");
  const output = applyMarkdownActionToText(source, table, "table.format");

  assert.match(output, /Before/);
  assert.match(output, /After/);
  assert.match(output, /\| A    \| Longer \|/);
  assert.match(output, /\| :--- \| -----: \|/);
});

test("formats Markdown tables without splitting escaped pipe cells", () => {
  const source = "| Name | Notes |\n| --- | --- |\n| Ann | Uses \\| pipe |";
  const { blocks } = buildMarkdownIndex(source);
  const table = blocks.find((block) => block.type === "table");

  assert.equal(
    applyMarkdownActionToText(source, table, "table.format"),
    "| Name | Notes        |\n| ---- | ------------ |\n| Ann  | Uses \\| pipe |"
  );
});

test("reads and preserves Markdown table alignments when resizing", () => {
  const source = "Before\n\n| Name | Score | Notes |\n| :--- | :---: | ---: |\n| Ann | 90 | OK |\n\nAfter";
  const { blocks } = buildMarkdownIndex(source);
  const table = blocks.find((block) => block.type === "table");

  assert.deepEqual(
    markdownTableDimensionsForBlock(source, table)?.alignments,
    ["left", "center", "right"]
  );
  assert.equal(
    applyMarkdownActionToText(source, table, "table.resize", {
      tableRows: 1,
      tableColumns: 4,
    }),
    "Before\n\n| Name | Score | Notes | Column 4 |\n| :--- | :---: | ---: | --- |\n| Ann | 90 | OK |  |\n\nAfter"
  );
});

test("resizes Markdown tables by preserving old cells and padding new cells", () => {
  const source = "Before\n\n| Name | Age |\n| --- | --- |\n| Ann | 20 |\n| Bob | 30 |\n\nAfter";
  const { blocks } = buildMarkdownIndex(source);
  const table = blocks.find((block) => block.type === "table");

  assert.equal(actionsForMarkdownBlock(table, "| Name | Age |").some((action) => action.id === "table.resize"), true);
  assert.equal(
    applyMarkdownActionToText(source, table, "table.resize", {
      tableRows: 3,
      tableColumns: 3,
    }),
    "Before\n\n| Name | Age | Column 3 |\n| --- | --- | --- |\n| Ann | 20 |  |\n| Bob | 30 |  |\n|  |  |  |\n\nAfter"
  );
});

test("resizes Markdown tables by dropping cells outside the requested size", () => {
  const source = "Before\n\n| Name | Age |\n| --- | --- |\n| Ann | 20 |\n| Bob | 30 |\n\nAfter";
  const { blocks } = buildMarkdownIndex(source);
  const table = blocks.find((block) => block.type === "table");

  assert.equal(
    applyMarkdownActionToText(source, table, "table.resize", {
      tableRows: 1,
      tableColumns: 1,
    }),
    "Before\n\n| Name |\n| --- |\n| Ann |\n\nAfter"
  );
});

test("resizes Markdown tables with edited cell content", () => {
  const source = "Before\n\n| Name | Age |\n| --- | --- |\n| Ann | 20 |\n\nAfter";
  const { blocks } = buildMarkdownIndex(source);
  const table = blocks.find((block) => block.type === "table");

  assert.equal(
    applyMarkdownActionToText(source, table, "table.resize", {
      tableRows: 1,
      tableColumns: 2,
      tableCells: [
        ["Name", "Role"],
        ["Ann", "Writer"],
      ],
    }),
    "Before\n\n| Name | Role |\n| --- | --- |\n| Ann | Writer |\n\nAfter"
  );
});

test("resizes Markdown tables without splitting escaped pipe cells", () => {
  const source = "Before\n\n| Name | Notes |\n| --- | --- |\n| Ann | Uses \\| pipe |\n\nAfter";
  const { blocks } = buildMarkdownIndex(source);
  const table = blocks.find((block) => block.type === "table");

  assert.equal(
    applyMarkdownActionToText(source, table, "table.resize", {
      tableRows: 1,
      tableColumns: 2,
    }),
    "Before\n\n| Name | Notes |\n| --- | --- |\n| Ann | Uses \\| pipe |\n\nAfter"
  );
});
