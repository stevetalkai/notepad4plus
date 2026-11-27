// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/json/contextMenu.test.js。
// 除本来源说明外，保留原模块内容。

import assert from "node:assert/strict";
import test from "node:test";

import {
  JSONContextMenuAction,
  jsonContextMenuCopyText,
  jsonContextMenuDescriptor,
} from "./contextMenu.js";
import {
  JSONDocumentFormat,
  parseJSONDocument,
} from "./document.js";

const LABELS = Object.freeze({
  copyKey: "复制键",
  copyValue: "复制值",
  copyJSONPath: "复制 JSONPath",
  copyJSONPointer: "复制 JSON Pointer",
});

test("builds a dedicated menu descriptor for a JSON node", async () => {
  const result = await parseJSONDocument(
    `{"users":[{"display name":"Ada"}]}`,
    JSONDocumentFormat.json
  );
  const node = result.document.nodesByPath.get(
    JSON.stringify(["users", 0, "display name"])
  );

  assert.deepEqual(jsonContextMenuDescriptor(node, LABELS), {
    kind: "jsonPreview",
    nodeID: node.id,
    canCopyKey: true,
    canCopyPointer: true,
    labels: LABELS,
  });
});

test("copies the selected JSON field without using the Monaco selection", async () => {
  const result = await parseJSONDocument(
    `{"users":[{"display name":"Ada"}]}`,
    JSONDocumentFormat.json
  );
  const node = result.document.nodesByPath.get(
    JSON.stringify(["users", 0, "display name"])
  );

  assert.equal(
    jsonContextMenuCopyText(JSONContextMenuAction.copyKey, node, result.document),
    "display name"
  );
  assert.equal(
    jsonContextMenuCopyText(JSONContextMenuAction.copyValue, node, result.document),
    "Ada"
  );
  assert.equal(
    jsonContextMenuCopyText(JSONContextMenuAction.copyJSONPath, node, result.document),
    `$.users[0]["display name"]`
  );
  assert.equal(
    jsonContextMenuCopyText(JSONContextMenuAction.copyJSONPointer, node, result.document),
    "/users/0/display name"
  );
});

test("disables key and JSON Pointer actions for the root node", async () => {
  const result = await parseJSONDocument(`{"enabled":true}`, JSONDocumentFormat.json);
  const root = result.document.root;

  assert.equal(jsonContextMenuDescriptor(root, LABELS).canCopyKey, false);
  assert.equal(jsonContextMenuDescriptor(root, LABELS).canCopyPointer, false);
  assert.equal(
    jsonContextMenuCopyText(JSONContextMenuAction.copyKey, root, result.document),
    null
  );
  assert.equal(
    jsonContextMenuCopyText(JSONContextMenuAction.copyJSONPointer, root, result.document),
    null
  );
});
