// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/json/formatDocument.test.js。
// 除本来源说明外，保留原模块内容。

import assert from "node:assert/strict";
import test from "node:test";

import { JSONDocumentFormat } from "./document.js";
import { formatJSONDocumentText } from "./formatDocument.js";

test("formats strict JSON with two-space indentation and keeps key order", async () => {
  const result = await formatJSONDocumentText(
    `{"z":1,"nested":{"value":true},"items":[1,2]}`,
    JSONDocumentFormat.json
  );

  assert.equal(result.ok, true);
  assert.equal(result.text, `{
  "z": 1,
  "nested": {
    "value": true
  },
  "items": [
    1,
    2
  ]
}`);
});

test("preserves JSONC comments and trailing commas", async () => {
  const result = await formatJSONDocumentText(
    `{// keep this comment
"enabled":true,}`,
    JSONDocumentFormat.jsonc
  );

  assert.equal(result.ok, true);
  assert.match(result.text, /\/\/ keep this comment/u);
  assert.match(result.text, /"enabled": true,/u);
  assert.equal(result.text.endsWith("\n"), false);
});

test("preserves JSON5 syntax and comments", async () => {
  const result = await formatJSONDocumentText(
    `{unquoted:'value',hex:0x10,// keep
items:[1,2,],}`,
    JSONDocumentFormat.json5
  );

  assert.equal(result.ok, true);
  assert.match(result.text, /unquoted: "value"/u);
  assert.match(result.text, /hex: 0x10, \/\/ keep/u);
  assert.match(result.text, /items: \[\n    1,\n    2,\n  \]/u);
  assert.equal(result.text.endsWith("\n"), false);
});

test("rejects invalid JSON without changing its text", async () => {
  const source = `{"enabled": tru}`;
  const result = await formatJSONDocumentText(source, JSONDocumentFormat.json);

  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "invalid");
  assert.equal(result.text, source);
});
