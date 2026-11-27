import assert from "node:assert/strict";
import test from "node:test";
import { mergeHTMLPreviewError, normalizeHTMLPreviewError } from "./previewErrors.js";

test("normalizes runtime and resource preview errors", () => {
  assert.deepEqual(
    normalizeHTMLPreviewError({ kind: "runtime", message: "Boom", line: 8, column: 4 }),
    {
      id: "runtime:Boom:::8:4:",
      kind: "runtime",
      message: "Boom",
      resourceURL: "",
      sourceURL: "",
      line: 8,
      column: 4,
      startOffset: null,
      endOffset: null,
      count: 1,
    }
  );

  const resource = normalizeHTMLPreviewError({
    kind: "resource",
    message: "img resource failed to load",
    resourceURL: "images/missing.png",
    startOffset: 12,
    endOffset: 38,
  });
  assert.equal(resource.startOffset, 12);
  assert.equal(resource.endOffset, 38);
});

test("merges repeated errors and keeps the most recent issue first", () => {
  let errors = mergeHTMLPreviewError([], { kind: "runtime", message: "First" });
  errors = mergeHTMLPreviewError(errors, { kind: "resource", message: "Missing", resourceURL: "a.png" });
  errors = mergeHTMLPreviewError(errors, { kind: "runtime", message: "First" });

  assert.deepEqual(errors.map(error => [error.message, error.count]), [
    ["First", 2],
    ["Missing", 1],
  ]);
});

test("ignores empty payloads and limits stored errors", () => {
  assert.deepEqual(mergeHTMLPreviewError([], null), []);
  assert.deepEqual(mergeHTMLPreviewError([], { message: "" }), []);

  let errors = [];
  for (let index = 0; index < 5; index += 1) {
    errors = mergeHTMLPreviewError(errors, { message: `Error ${index}` }, 3);
  }
  assert.deepEqual(errors.map(error => error.message), ["Error 4", "Error 3", "Error 2"]);
});
