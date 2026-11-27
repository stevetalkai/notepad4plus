import assert from "node:assert/strict";
import test from "node:test";
import { buildHTMLStructure } from "./htmlStructure.js";

test("builds a useful nested structure without listing inline decoration tags", () => {
  const source = `<!doctype html>
<html lang="zh-CN">
<head><title>Example</title></head>
<body>
  <header id="top"><nav aria-label="Main"><a href="#">Home</a></nav></header>
  <main class="content wide">
    <section id="intro"><h1>Hello <strong>world</strong></h1><p>Text</p></section>
  </main>
</body>
</html>`;

  const structure = buildHTMLStructure(source);
  const html = structure[0];
  const body = html.children.find(node => node.tag === "body");
  const header = body.children.find(node => node.tag === "header");
  const main = body.children.find(node => node.tag === "main");
  const section = main.children[0];

  assert.equal(html.label, "html");
  assert.equal(header.label, "header#top");
  assert.equal(header.children[0].label, 'nav “Main”');
  assert.equal(main.label, "main.content.wide");
  assert.equal(section.label, "section#intro");
  assert.equal(section.children[0].label, 'h1 “Hello world”');
  assert.equal(
    source.slice(section.startOffset, section.endOffset),
    '<section id="intro">'
  );
  assert.equal(flatten(structure).some(node => node.tag === "strong" || node.tag === "p"), false);
});

test("includes identified div containers but skips anonymous nested divs", () => {
  const structure = buildHTMLStructure(`
    <div id="app">
      <div><div class="card">Card</div></div>
    </div>
  `);

  assert.equal(structure.length, 1);
  assert.equal(structure[0].label, "div#app");
  assert.equal(structure[0].children[0].label, "div.card");
});

test("keeps source positions and tolerates incomplete HTML", () => {
  const source = "<main>\n<section><h2>Working draft";
  const structure = buildHTMLStructure(source);
  const section = structure[0].children[0];
  const heading = section.children[0];

  assert.equal(structure[0].line, 1);
  assert.equal(section.line, 2);
  assert.equal(heading.label, 'h2 “Working draft”');
  assert.equal(heading.startOffset, source.indexOf("<h2>"));
});

test("ignores tag-looking text in comments and scripts", () => {
  const structure = buildHTMLStructure(`
    <!-- <main id="fake"> -->
    <script>const example = "<section id='fake'>";</script>
    <main id="real"></main>
  `);

  assert.deepEqual(structure.map(node => node.label), ["main#real"]);
});

function flatten(nodes) {
  return nodes.flatMap(node => [node, ...flatten(node.children)]);
}
