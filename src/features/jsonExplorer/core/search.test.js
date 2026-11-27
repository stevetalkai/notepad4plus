// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/json/search.test.js。
// 除本来源说明外，保留原模块内容。

import assert from "node:assert/strict";
import test from "node:test";

import {
  JSONDocumentFormat,
  parseJSONDocument,
} from "./document.js";
import {
  JSONSearchScope,
  searchJSONNodes,
} from "./search.js";

const document = (await parseJSONDocument(
  `{"users":[{"name":"Ada Lovelace","role":"admin"},{"name":"Lin","role":"reader"}]}`,
  JSONDocumentFormat.json
)).document;

test("searches keys, paths, and scalar values independently", () => {
  assert.equal(searchJSONNodes(document, "name", JSONSearchScope.key).length, 2);
  assert.equal(searchJSONNodes(document, "users[1].role", JSONSearchScope.path)[0].node.value, "reader");
  assert.equal(searchJSONNodes(document, "lovelace", JSONSearchScope.value)[0].node.value, "Ada Lovelace");
});

test("ranks exact key matches ahead of path and value matches", () => {
  const result = searchJSONNodes(document, "role", JSONSearchScope.all);
  assert.equal(result[0].field, "key");
  assert.equal(result[0].node.key, "role");
});
