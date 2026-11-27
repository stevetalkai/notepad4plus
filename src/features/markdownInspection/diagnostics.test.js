import assert from "node:assert/strict";
import test from "node:test";
import {
  MARKDOWN_INSPECTION_CHECKS,
  runMarkdownInspection,
} from "./diagnostics.js";

test("runs every Markdown inspection check in order and reports a clean document", async () => {
  const events = [];
  const requestedPaths = [];
  const source = [
    "---",
    "title: Inspection sample",
    "---",
    "",
    "# Introduction",
    "",
    "[Jump to details](#details)",
    "",
    "![Architecture](images/architecture.png)",
    "",
    "| Name | Value |",
    "| --- | --- |",
    "| One | 1 |",
    "",
    "```js",
    "console.log('ok')",
    "```",
    "",
    "[Guide][guide]",
    "",
    "[guide]: guide.md",
    "",
    "## Details",
  ].join("\n");

  const report = await runMarkdownInspection(source, {
    baseURL: "http://127.0.0.1:9000/__preview-root__/token/",
    fetchImpl: async (url) => {
      requestedPaths.push(url.pathname);
      return { ok: true, status: 200 };
    },
    onCheckStart: ({ id }) => events.push(`start:${id}`),
    onCheckComplete: ({ id }) => events.push(`complete:${id}`),
  });

  assert.equal(report.errorCount, 0);
  assert.equal(report.warningCount, 0);
  assert.equal(report.infoCount, 0);
  assert.equal(report.completedCount, MARKDOWN_INSPECTION_CHECKS.length);
  assert.deepEqual(
    events,
    MARKDOWN_INSPECTION_CHECKS.flatMap(({ id }) => [`start:${id}`, `complete:${id}`])
  );
  assert.equal(requestedPaths.some((path) => path.endsWith("/images/architecture.png")), true);
  assert.equal(requestedPaths.some((path) => path.endsWith("/guide.md")), true);
});

test("reports heading, link, image, code and front matter issues with source lines", async () => {
  const source = [
    "---",
    "title: First",
    "title: Second",
    "---",
    "",
    "# Title",
    "",
    "### Details",
    "",
    "# Title",
    "",
    "[Missing heading](#not-here)",
    "",
    "![](missing.png)",
    "",
    "```",
    "unclosed",
  ].join("\n");

  const report = await runMarkdownInspection(source, {
    baseURL: "http://127.0.0.1:9000/__preview-root__/token/",
    fetchImpl: async () => ({ ok: false, status: 404 }),
  });
  const codes = new Set(report.issues.map((issue) => issue.code));

  assert.equal(codes.has("frontmatter-duplicate-key"), true);
  assert.equal(codes.has("heading-level-skip"), true);
  assert.equal(codes.has("heading-duplicate"), true);
  assert.equal(codes.has("link-anchor-missing"), true);
  assert.equal(codes.has("image-alt-missing"), true);
  assert.equal(codes.has("code-language-missing"), true);
  assert.equal(codes.has("code-fence-unclosed"), true);
  assert.equal(codes.has("local-resource-missing"), true);
  assert.equal(report.issues.find((issue) => issue.code === "link-anchor-missing")?.line, 12);
});

test("reports undefined reference labels and duplicate definitions", async () => {
  const source = [
    "# References",
    "",
    "Read [missing][unknown] and [known][guide].",
    "",
    "[guide]: guide.md",
    "[guide]: duplicate.md",
  ].join("\n");

  const report = await runMarkdownInspection(source, {
    baseURL: "http://127.0.0.1:9000/__preview-root__/token/",
    fetchImpl: async () => ({ ok: true, status: 200 }),
  });
  const codes = report.issues.map((issue) => issue.code);

  assert.equal(codes.includes("reference-undefined"), true);
  assert.equal(codes.includes("reference-duplicate"), true);
});

test("reports table rows whose cell count differs from the header", async () => {
  const source = [
    "# Table",
    "",
    "| A | B |",
    "| --- | --- |",
    "| only one |",
    "| one | two | three |",
  ].join("\n");

  const report = await runMarkdownInspection(source);
  const tableIssues = report.issues.filter((issue) => issue.code === "table-column-count");

  assert.equal(tableIssues.length, 2);
  assert.deepEqual(tableIssues.map((issue) => issue.values.actual), [1, 3]);
});

test("skips local resource checks when the current file has no available base folder", async () => {
  const report = await runMarkdownInspection("# Image\n\n![Cover](images/cover.png)");
  const localResult = report.results.find((result) => result.id === "localResources");

  assert.equal(localResult.status, "skipped");
  assert.equal(localResult.noteCode, "local-resource-unavailable");
  assert.equal(report.skippedCount, 1);
});

test("accepts generated duplicate heading anchors", async () => {
  const source = [
    "# Repeat",
    "",
    "# Repeat",
    "",
    "[Second heading](#repeat-1)",
  ].join("\n");

  const report = await runMarkdownInspection(source);

  assert.equal(report.issues.some((issue) => issue.code === "link-anchor-missing"), false);
  assert.equal(report.issues.some((issue) => issue.code === "heading-duplicate"), true);
});
