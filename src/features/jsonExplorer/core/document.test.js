// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/json/document.test.js。
// 除本来源说明外，保留原模块内容。

import assert from "node:assert/strict";
import test from "node:test";

import {
  JSONDocumentFormat,
  copyableNodeValue,
  findNodeAtOffset,
  formatJSONPath,
  formatJSONPointer,
  parseJSONDocument,
  resolveJSONDocumentFormat,
} from "./document.js";

test("builds a positioned node tree for standard JSON", async () => {
  const source = `{
  "users": [
    { "name": "Ada", "active": true },
    { "name": "Lin", "active": false }
  ]
}`;
  const result = await parseJSONDocument(source, JSONDocumentFormat.json);

  assert.equal(result.ok, true);
  assert.equal(result.document.root.type, "object");
  assert.equal(result.document.root.children[0].key, "users");
  const name = result.document.nodesByPath.get(JSON.stringify(["users", 1, "name"]));
  assert.equal(name.value, "Lin");
  assert.equal(source.slice(name.startOffset, name.endOffset), `"Lin"`);
  assert.equal(findNodeAtOffset(result.document, source.indexOf(`"name"`, 40)).key, "name");
});

test("keeps JSON strict while allowing comments and trailing commas in JSONC", async () => {
  const source = `{
    // development endpoint
    "endpoint": "http://localhost",
  }`;

  assert.equal((await parseJSONDocument(source, JSONDocumentFormat.json)).ok, false);
  const jsonc = await parseJSONDocument(source, JSONDocumentFormat.jsonc);
  assert.equal(jsonc.ok, true);
  assert.equal(jsonc.document.root.children[0].value, "http://localhost");
});

test("supports JSON5 values and source positions without changing their syntax", async () => {
  const source = `{
    unquoted: 'value',
    hex: 0xdecaf,
    ratio: .5,
    limits: [Infinity, -Infinity, NaN,],
  }`;
  const result = await parseJSONDocument(source, JSONDocumentFormat.json5);

  assert.equal(result.ok, true);
  assert.equal(result.document.nodesByPath.get(JSON.stringify(["unquoted"])).value, "value");
  assert.equal(result.document.nodesByPath.get(JSON.stringify(["hex"])).value, 0xdecaf);
  assert.equal(result.document.nodesByPath.get(JSON.stringify(["ratio"])).value, 0.5);
  const infinity = result.document.nodesByPath.get(JSON.stringify(["limits", 0]));
  const negativeInfinity = result.document.nodesByPath.get(JSON.stringify(["limits", 1]));
  const nan = result.document.nodesByPath.get(JSON.stringify(["limits", 2]));
  assert.equal(source.slice(infinity.startOffset, infinity.endOffset), "Infinity");
  assert.equal(negativeInfinity.value, -Infinity);
  assert.equal(Number.isNaN(nan.value), true);
  assert.match(copyableNodeValue(result.document.root, JSONDocumentFormat.json5), /unquoted: 'value'/u);
});

test("formats JSONPath and JSON Pointer for ordinary and escaped keys", () => {
  const path = ["users", 0, "display name", "a/b~c"];
  assert.equal(formatJSONPath(path), `$.users[0]["display name"]["a/b~c"]`);
  assert.equal(formatJSONPointer(path), "/users/0/display name/a~1b~0c");
});

test("resolves only JSON-specific file formats", () => {
  assert.equal(resolveJSONDocumentFormat("settings.json", "json"), JSONDocumentFormat.json);
  assert.equal(resolveJSONDocumentFormat("settings.jsonc", "json"), JSONDocumentFormat.jsonc);
  assert.equal(resolveJSONDocumentFormat("settings.json5", "json5"), JSONDocumentFormat.json5);
  assert.equal(resolveJSONDocumentFormat("main.swift", "swift"), JSONDocumentFormat.json);
});

test("returns a useful parse position for invalid content", async () => {
  const result = await parseJSONDocument(`{"enabled": tru}`, JSONDocumentFormat.json);
  assert.equal(result.ok, false);
  assert.equal(result.error.offset > 0, true);
  assert.equal(result.error.length >= 1, true);
});
