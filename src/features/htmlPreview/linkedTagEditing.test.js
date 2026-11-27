import assert from "node:assert/strict";
import test from "node:test";
import {
  readStoredHTMLLinkedTagEditing,
  repairForEditedHTMLTag,
  writeStoredHTMLLinkedTagEditing,
} from "./linkedTagEditing.js";

test("repairs a closing tag after editing its paired opening tag", () => {
  const source = '<section class="card">内容</section>';
  const repair = repairForEditedHTMLTag(source, { rangeOffset: 1, rangeLength: 7, text: "article" });

  assert.deepEqual(repair, {
    startOffset: source.lastIndexOf("section"),
    endOffset: source.lastIndexOf("section") + "section".length,
    text: "article",
  });
});

test("repairs an opening tag after editing its paired closing tag", () => {
  const source = "<section>内容</section>";
  const repair = repairForEditedHTMLTag(source, { rangeOffset: source.lastIndexOf("section"), rangeLength: 7, text: "article" });

  assert.deepEqual(repair, {
    startOffset: source.indexOf("section"),
    endOffset: source.indexOf("section") + "section".length,
    text: "article",
  });
});

test("keeps nested tags paired by structure instead of tag name", () => {
  const source = "<main><article><section>内层</section></article></main>";
  const edited = source.replace("<article>", "<aside>");
  const repair = repairForEditedHTMLTag(source, { rangeOffset: source.indexOf("article"), rangeLength: 7, text: "aside" });

  assert.equal(edited.slice(repair.startOffset, repair.endOffset), "article");
  assert.equal(repair.text, "aside");
});

test("ignores void, self-closing, unmatched and already matching tags", () => {
  ["<img>", "<card />", "<aside>", "<section></section>"].forEach(source => {
    assert.equal(repairForEditedHTMLTag(source, { rangeOffset: 1, rangeLength: source.indexOf(">") - 1, text: "section" }), null);
  });
});

test("does not guess pairs in omitted-end-tag or malformed documents", () => {
  for (const source of ["<ul><li>one<li>two</ul>", "<div><span>hello</div>", "<div>hello</section>"]) {
    const start = source.lastIndexOf("</") + 2;
    assert.equal(repairForEditedHTMLTag(source, {
      rangeOffset: start, rangeLength: source.length - start - 1, text: "article",
    }), null);
  }
});

test("does not synchronize a pasted element, attribute edit, empty or void name", () => {
  const source = '<div class="box">hello</div>';
  for (const change of [
    { rangeOffset: 0, rangeLength: source.length, text: "<section>text</section>" },
    { rangeOffset: 12, rangeLength: 3, text: "wide" },
    { rangeOffset: 1, rangeLength: 3, text: "" },
    { rangeOffset: 1, rangeLength: 3, text: "br" },
  ]) assert.equal(repairForEditedHTMLTag(source, change), null);
});

test("defaults to enabled and persists the user's choice", () => {
  const values = new Map();
  const storage = {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, value),
  };

  assert.equal(readStoredHTMLLinkedTagEditing(storage), true);
  writeStoredHTMLLinkedTagEditing(storage, false);
  assert.equal(readStoredHTMLLinkedTagEditing(storage), false);
});
