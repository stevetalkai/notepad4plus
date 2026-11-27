import assert from "node:assert/strict";
import test from "node:test";
import { buildHTMLQuickEdit, HTML_QUICK_EDIT_GROUPS } from "./htmlQuickEdits.js";

test("wraps selected HTML text and keeps the original text selected", () => {
  const edit = buildHTMLQuickEdit("wrap.strong", "Important");

  assert.deepEqual(edit, {
    text: "<strong>Important</strong>",
    selectionStart: 8,
    selectionEnd: 17,
  });
});

test("places the cursor between empty paired tags", () => {
  const edit = buildHTMLQuickEdit("wrap.div");

  assert.equal(edit.text, "<div></div>");
  assert.equal(edit.selectionStart, 5);
  assert.equal(edit.selectionEnd, 5);
});

test("keeps selected link text and places an empty link correctly", () => {
  const selected = buildHTMLQuickEdit("wrap.link", "Read more");
  const empty = buildHTMLQuickEdit("wrap.link");

  assert.equal(selected.text, '<a href="">Read more</a>');
  assert.equal(selected.text.slice(selected.selectionStart, selected.selectionEnd), "Read more");
  assert.equal(empty.text, '<a href=""></a>');
  assert.equal(empty.selectionStart, 9);
  assert.equal(empty.selectionEnd, 9);
});

test("selects the replaceable path in inserted resource tags", () => {
  for (const actionID of ["insert.image", "insert.stylesheet", "insert.script"]) {
    const edit = buildHTMLQuickEdit(actionID);
    const selected = edit.text.slice(edit.selectionStart, edit.selectionEnd);
    assert.ok(selected.length > 0, `${actionID} should select its path`);
    assert.match(selected, /\.(?:png|css|js)$/u);
  }
});

test("defines a valid edit for every quick action shown in the menu", () => {
  for (const group of HTML_QUICK_EDIT_GROUPS) {
    for (const actionID of group.actionIDs) {
      assert.ok(buildHTMLQuickEdit(actionID), `${actionID} should be implemented`);
    }
  }
  assert.equal(buildHTMLQuickEdit("unknown"), null);
});
