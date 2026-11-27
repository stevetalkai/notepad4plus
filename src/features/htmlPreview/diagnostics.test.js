import assert from "node:assert/strict";
import test from "node:test";
import { HTML_INSPECTION_CHECKS, runHTMLInspection } from "./diagnostics.js";

test("runs all HTML checks in order and accepts a complete accessible document", async () => {
  const events = [];
  const source = [
    "<!doctype html>",
    '<html lang="zh-CN">',
    "<head>",
    '  <meta charset="UTF-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    "  <title>Example</title>",
    "</head>",
    "<body>",
    '  <img src="cover.jpg" alt="封面">',
    "  <form>",
    '    <label for="email">邮箱</label>',
    '    <input id="email" name="email" type="email">',
    "  </form>",
    '  <a href="#details">详情</a>',
    '  <section id="details">内容</section>',
    "</body>",
    "</html>",
  ].join("\n");

  const report = await runHTMLInspection(source, {
    onCheckStart: ({ id }) => events.push(`start:${id}`),
    onCheckComplete: ({ id }) => events.push(`complete:${id}`),
  });

  assert.equal(report.issues.length, 0);
  assert.equal(report.completedCount, HTML_INSPECTION_CHECKS.length);
  assert.deepEqual(
    events,
    HTML_INSPECTION_CHECKS.flatMap(({ id }) => [`start:${id}`, `complete:${id}`])
  );
});

test("reports page settings, images, form fields, duplicate IDs and missing page targets", async () => {
  const source = [
    "<html>",
    "<head></head>",
    "<body>",
    '  <img src="photo.jpg">',
    "  <form>",
    '    <input id="shared">',
    '    <input id="shared" aria-label="Search">',
    "  </form>",
    '  <a href="#missing">Jump</a>',
    "</body>",
    "</html>",
  ].join("\n");

  const report = await runHTMLInspection(source);
  const codes = new Set(report.issues.map(issue => issue.code));

  [
    "doctype-missing",
    "html-lang-missing",
    "title-missing",
    "charset-missing",
    "viewport-missing",
    "image-alt-missing",
    "control-label-missing",
    "control-name-missing",
    "duplicate-id",
    "fragment-target-missing",
  ].forEach(code => assert.equal(codes.has(code), true, `expected ${code}`));
  assert.equal(report.issues.find(issue => issue.code === "duplicate-id")?.line, 7);
});

test("finds mismatched, duplicate and unfinished tags without treating script text as HTML", async () => {
  const source = [
    "<div class='one' class='two'>",
    "  <script>if (left < right) console.log('<fake>');</script>",
    "  <span>text",
    "</div>",
    "<section",
  ].join("\n");

  const report = await runHTMLInspection(source);
  const codes = report.issues.map(issue => issue.code);

  assert.equal(codes.includes("duplicate-attribute"), true);
  assert.equal(codes.includes("unclosed-tag"), true);
  assert.equal(codes.includes("unterminated-tag"), true);
  assert.equal(report.issues.some(issue => issue.values?.tag === "fake"), false);
});

test("accepts optional HTML end tags and controls wrapped by labels", async () => {
  const source = [
    "<ul><li>One<li>Two</ul>",
    "<p>First<p>Second",
    "<form><label>Email <input name='email'></label></form>",
  ].join("\n");

  const report = await runHTMLInspection(source);

  assert.equal(report.issues.some(issue => issue.code === "unclosed-tag"), false);
  assert.equal(report.issues.some(issue => issue.code === "control-label-missing"), false);
});

test("does not require full-page settings for an HTML fragment", async () => {
  const report = await runHTMLInspection('<section id="card"><h2>Card</h2></section>');
  const codes = report.issues.map(issue => issue.code);

  assert.equal(codes.includes("doctype-missing"), false);
  assert.equal(codes.includes("html-lang-missing"), false);
  assert.equal(codes.includes("viewport-missing"), false);
});

test("treats legacy named anchors as page targets without confusing them with duplicate IDs", async () => {
  const report = await runHTMLInspection([
    '<a name="details"></a>',
    '<div id="details"></div>',
    '<a href="#details">Jump</a>',
  ].join("\n"));

  assert.equal(report.issues.some(issue => issue.code === "duplicate-id"), false);
  assert.equal(report.issues.some(issue => issue.code === "fragment-target-missing"), false);
});
