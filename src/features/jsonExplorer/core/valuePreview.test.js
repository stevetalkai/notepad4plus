// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/json/valuePreview.test.js。
// 除本来源说明外，保留原模块内容。

import assert from "node:assert/strict";
import test from "node:test";

import { imagePreviewURLForJSONNode } from "./valuePreview.js";

test("recognizes remote and data image URLs in string nodes", () => {
  const remoteURL = "https://cdn.example.com/photo.WEBP?width=800#preview";
  const dataURL = "data:image/png;base64,iVBORw0KGgo=";

  assert.equal(imagePreviewURLForJSONNode({ type: "string", value: remoteURL }), remoteURL);
  assert.equal(imagePreviewURLForJSONNode({ type: "string", value: dataURL }), dataURL);
});

test("does not preview ordinary URLs, local paths, or non-string values as images", () => {
  assert.equal(
    imagePreviewURLForJSONNode({ type: "string", value: "https://example.com/article" }),
    null
  );
  assert.equal(imagePreviewURLForJSONNode({ type: "string", value: "./cover.png" }), null);
  assert.equal(imagePreviewURLForJSONNode({ type: "number", value: 123 }), null);
});
