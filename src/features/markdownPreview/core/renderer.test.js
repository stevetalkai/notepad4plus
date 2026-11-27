// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/markdown/renderer.test.js.
// Preserved from the original module; all production imports remain local.
import test from "node:test";
import assert from "node:assert/strict";
import { buildMarkdownIndex, findMarkdownBlockAtLine } from "./astIndex.js";
import { buildMarkdownExportDocument } from "./exportHtml.js";
import { processMarkdownPreview } from "./renderer.js";

test("builds a Markdown block index with structural metadata", () => {
  const source = [
    "# Title",
    "",
    "![Cover](./assets/cover.png)",
    "",
    "| A | B |",
    "| - | - |",
    "| 1 | 2 |",
    "",
    "```mermaid",
    "graph TD",
    "A-->B",
    "```",
  ].join("\n");

  const { blocks } = buildMarkdownIndex(source);
  assert.equal(blocks[0].type, "heading");
  assert.equal(blocks[0].depth, 1);
  assert.equal(blocks[0].title, "Title");
  assert.equal(blocks.some((block) => block.type === "image" && block.url === "./assets/cover.png"), true);
  assert.equal(blocks.some((block) => block.type === "table"), true);
  assert.equal(blocks.some((block) => block.type === "mermaid" && block.language === "mermaid"), true);
  assert.equal(findMarkdownBlockAtLine(blocks, 6)?.type, "table");
});

test("renders preview HTML with source-line markers and rewritten relative image URLs", async () => {
  const result = await processMarkdownPreview("## Intro\n\n![Alt](./img.png)", {
    baseURL: "http://127.0.0.1:3000/__preview-root__/token/docs/",
  });

  assert.equal(result.error, null);
  assert.match(result.html, /data-source-line="1"/);
  assert.match(result.html, /data-md-node-type="heading"/);
  assert.match(result.html, /src="http:\/\/127\.0\.0\.1:3000\/__preview-root__\/token\/docs\/img\.png"/);
});

test("marks standalone Markdown image paragraphs for centered preview layout", async () => {
  const result = await processMarkdownPreview("Before ![inline](./inline.png)\n\n![Cover](./cover.png)");

  assert.equal(result.error, null);
  assert.match(result.html, /class="markdown-block markdown-image-block"/);
  assert.match(result.html, /data-md-node-type="image"/);
  assert.doesNotMatch(result.html, /Before[^<]*<img[^>]+class="[^"]*markdown-image-block/);
});

test("uses authorized file URLs before resolving parent-relative Markdown and HTML images", async () => {
  const first = "http://127.0.0.1:3000/__preview__/first/shared.svg";
  const second = "http://127.0.0.1:3000/__preview__/second/shared.svg#view";
  const chinese = "http://127.0.0.1:3000/__preview__/third/image.svg";
  const result = await processMarkdownPreview([
    "![first](../../external/shared.svg)",
    "![second][outside]",
    "",
    "[outside]: ../../../external/shared.svg#view",
    "",
    "![中文](<images/正常 图片.svg>)",
    '<img src="images/正常%20图片.svg">',
    "![remote](https://example.com/image.png)",
    "[link](../other.md)",
  ].join("\n"), {
    baseURL: "http://127.0.0.1:3000/__preview-root__/token/",
    imageURLs: {
      "../../external/shared.svg": first,
      "../../../external/shared.svg#view": second,
      "images/正常 图片.svg": chinese,
    },
  });
  assert.equal(result.error, null);
  assert.ok(result.html.includes(`src="${first}"`));
  assert.ok(result.html.includes(`src="${second}"`));
  assert.equal(result.html.split(`src="${chinese}"`).length - 1, 2);
  assert.match(result.html, /src="https:\/\/example.com\/image.png"/);
  assert.match(result.html, /href="http:\/\/127.0.0.1:3000\/__preview-root__\/other.md"/);
});

test("does not confuse an encoded filename hash with an SVG fragment", async () => {
  const result = await processMarkdownPreview("![](../a%23view.svg)\n![](../a#view.svg)", {
    imageURLs: {
      "../a%23view.svg": "http://127.0.0.1/__preview__/filename/image.svg",
      "../a#view.svg": "http://127.0.0.1/__preview__/fragment/a#view.svg",
    },
  });
  assert.equal(result.error, null);
  assert.match(result.html, /src="http:\/\/127.0.0.1\/__preview__\/filename\/image.svg"/);
  assert.match(result.html, /src="http:\/\/127.0.0.1\/__preview__\/fragment\/a#view.svg"/);
});

test("uses the same block id for standalone links in the index and preview", async () => {
  const source = "```bash\necho test\n```\n[新浪](https://sina.cn)";
  const { blocks } = buildMarkdownIndex(source);
  const linkBlock = blocks.find((block) => block.type === "link");
  const result = await processMarkdownPreview(source);

  assert.equal(linkBlock?.id, "md-link-4-4");
  assert.match(result.html, new RegExp(`data-md-node-type="link" data-md-block-id="${linkBlock.id}"`));
});

test("renders GFM table column alignment", async () => {
  const result = await processMarkdownPreview([
    "| 项目 | 数量 | 价格 |",
    "| :---: | :---: | :---: |",
    "| 苹果 | 1 | 10 |",
  ].join("\n"));

  assert.equal(result.error, null);
  assert.match(result.html, /<th align="center"[^>]*>项目<\/th>/);
  assert.match(result.html, /<td align="center"[^>]*>苹果<\/td>/);
});

test("renders source soft line breaks by default", async () => {
  const result = await processMarkdownPreview("联系 a@b.com\n请发到 support@example.com");

  assert.equal(result.error, null);
  assert.match(result.html, /联系 <a href="mailto:a@b.com">a@b.com<\/a><br>/);
  assert.match(result.html, /请发到 <a href="mailto:support@example.com">support@example.com<\/a>/);
});

test("renders ordinary source line breaks as Markdown preview line breaks", async () => {
  const result = await processMarkdownPreview("第一行\n第二行");

  assert.equal(result.error, null);
  assert.match(result.html, /第一行<br>/);
  assert.match(result.html, /第二行/);
});

test("renders GFM task checkboxes as interactive preview controls", async () => {
  const result = await processMarkdownPreview("- [ ] Todo\n- [x] Done");

  assert.equal(result.error, null);
  assert.match(result.html, /<input[^>]*data-markdown-task-checkbox="true"[^>]*>/);
  assert.doesNotMatch(result.html, /<input[^>]*disabled/);
});

test("renders optional copy buttons for preview code blocks", async () => {
  const result = await processMarkdownPreview("```js\nconsole.log(1)\n```", {
    enableCodeCopyButtons: true,
  });

  assert.equal(result.error, null);
  assert.match(result.html, /<pre[^>]*class="[^"]*markdown-code-block/);
  assert.match(result.html, /<button[^>]*data-markdown-code-copy="true"[^>]*>/);
  assert.match(result.html, /<button[^>]*aria-label="Copy code"[^>]*>/);
});

test("does not include code copy buttons by default", async () => {
  const result = await processMarkdownPreview("```js\nconsole.log(1)\n```");

  assert.equal(result.error, null);
  assert.doesNotMatch(result.html, /data-markdown-code-copy="true"/);
});

test("keeps Xiaohongshu shortcodes as text in Markdown preview", async () => {
  const result = await processMarkdownPreview("今天很开心[微笑R]\n\n继续加油[点赞R][鼓掌R][派对R]");

  assert.equal(result.error, null);
  assert.match(result.html, /今天很开心\[微笑R\]/);
  assert.match(result.html, /继续加油\[点赞R\]\[鼓掌R\]\[派对R\]/);
  assert.doesNotMatch(result.html, /<img\b/);
});

test("keeps Xiaohongshu shortcodes as text in inline and fenced code", async () => {
  const result = await processMarkdownPreview("`[点赞R]`\n\n```text\n[微笑R]\n```");

  assert.equal(result.error, null);
  assert.match(result.html, /<code>\[点赞R\]<\/code>/);
  assert.match(result.html, /\[微笑R\]/);
  assert.doesNotMatch(result.html, /<img\b/);
});

test("exports Markdown through the same renderer instead of raw source text", async () => {
  const html = await buildMarkdownExportDocument({
    title: "Export",
    text: "# Export\n\n- [x] Done",
  });

  assert.match(html, /<main class="markdown-export">/);
  assert.match(html, /<h1/);
  assert.match(html, /Export/);
  assert.match(html, /type="checkbox"/);
  assert.doesNotMatch(html, /<pre># Export/);
});

test("keeps Xiaohongshu shortcodes as text in Markdown export", async () => {
  const html = await buildMarkdownExportDocument({
    title: "Export",
    text: "今天很开心[微笑R]",
  });

  assert.match(html, /\[微笑R\]/);
  assert.doesNotMatch(html, /<img\b/);
});

test("can add a watermark to Markdown long image exports", async () => {
  const html = await buildMarkdownExportDocument({
    title: "Export",
    text: "# Export",
    watermarkText: "notePad++++ Free",
  });

  assert.match(html, /class="markdown-export-watermark"/);
  assert.match(html, /--markdown-export-watermark-image:/);
  assert.match(html, /notePad%2B%2B%2B%2B%20Free/);
  assert.match(html, /background-repeat: repeat;/);
});
