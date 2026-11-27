import assert from "node:assert/strict";
import { before, test } from "node:test";
import { loadMonacoModelRuntime } from "../../test-support/monacoModelRuntime.js";
import { createHTMLLinkedTagSynchronizer } from "./linkedTagSynchronizer.js";

let monaco;
before(async () => { monaco = await loadMonacoModelRuntime(); });

function setup(t, source = "<div>hello</div>") {
  const model = monaco.editor.createModel(source, "html");
  let enabled = true;
  const sync = createHTMLLinkedTagSynchronizer(
    model => model && !model.isDisposed() && model.getLanguageId() === "html",
    () => enabled
  );
  sync.reset(model);
  const subscription = model.onDidChangeContent(event => sync.synchronize(monaco, model, event));
  t.after(() => { subscription.dispose(); model.dispose(); });
  const edit = (start, length, text) => {
    const from = model.getPositionAt(start);
    const to = model.getPositionAt(start + length);
    model.pushEditOperations(null, [{
      range: new monaco.Range(from.lineNumber, from.column, to.lineNumber, to.column), text,
    }], () => null);
  };
  return { model, edit, setEnabled: value => { enabled = value; } };
}

for (const side of ["opening", "closing"]) {
  test(`renaming the ${side} tag is one reversible edit with real Monaco`, async t => {
    const { model, edit } = setup(t);
    model.pushStackElement();
    edit(side === "opening" ? 1 : 12, 3, "section");
    model.pushStackElement();
    assert.equal(model.getValue(), "<section>hello</section>");
    await model.undo();
    assert.equal(model.getValue(), "<div>hello</div>");
    await model.redo();
    assert.equal(model.getValue(), "<section>hello</section>");
  });
}

test("typing and deleting name characters preserves the full undo history", async t => {
  const { model, edit } = setup(t);
  edit(model.getValue().lastIndexOf(">"), 0, "x");
  edit(model.getValue().lastIndexOf(">"), 0, "y");
  edit(model.getValue().lastIndexOf(">") - 1, 1, "");
  model.pushStackElement();
  const edited = model.getValue();
  assert.equal(edited, "<divx>hello</divx>");
  await model.undo();
  assert.equal(model.getValue(), "<div>hello</div>");
  await model.redo();
  assert.equal(model.getValue(), edited);
});

test("omitted li endings never cause a list item to be renamed", t => {
  const { model, edit } = setup(t, "<ul><li>one<li>two</ul>");
  edit(model.getValue().lastIndexOf("ul"), 2, "ol");
  assert.equal(model.getValue(), "<ul><li>one<li>two</ol>");
});

test("disabled edits and resets refresh the pairing snapshot", t => {
  const { model, edit, setEnabled } = setup(t);
  setEnabled(false);
  edit(5, 5, "new text");
  setEnabled(true);
  edit(model.getValue().lastIndexOf("div"), 3, "article");
  assert.equal(model.getValue(), "<article>new text</article>");
  model.setValue("<main>reset</main>");
  edit(1, 4, "aside");
  assert.equal(model.getValue(), "<aside>reset</aside>");
});

test("other file languages do not receive automatic tag edits", t => {
  const { model, edit } = setup(t);
  monaco.editor.setModelLanguage(model, "xml");
  edit(1, 3, "section");
  assert.equal(model.getValue(), "<section>hello</div>");
});

test("separate body edits can be undone before the paired tag rename", async t => {
  const { model, edit } = setup(t);
  edit(12, 3, "section");
  model.pushStackElement();
  edit(9, 5, "world");
  model.pushStackElement();
  await model.undo();
  assert.equal(model.getValue(), "<section>hello</section>");
  await model.undo();
  assert.equal(model.getValue(), "<div>hello</div>");
  await model.redo();
  await model.redo();
  assert.equal(model.getValue(), "<section>world</section>");
});

test("a model switch never reuses another document's tag pairs", t => {
  const first = monaco.editor.createModel("<div>first</div>", "html");
  const second = monaco.editor.createModel("<main>second</main>", "html");
  const sync = createHTMLLinkedTagSynchronizer(model => Boolean(model), () => true);
  sync.reset(first);
  sync.reset(second);
  const subscription = second.onDidChangeContent(event => sync.synchronize(monaco, second, event));
  t.after(() => { subscription.dispose(); first.dispose(); second.dispose(); });
  second.pushEditOperations(null, [{ range: new monaco.Range(1,2,1,6), text: "aside" }], () => null);
  assert.equal(first.getValue(), "<div>first</div>");
  assert.equal(second.getValue(), "<aside>second</aside>");
});

test("disallowed models are not read or modified", () => {
  const sync = createHTMLLinkedTagSynchronizer(() => false, () => true);
  const model = { getValue() { assert.fail("must not read a large or non-HTML document"); } };
  sync.reset(model);
  assert.equal(sync.synchronize(monaco, model, { changes: [] }), false);
});
