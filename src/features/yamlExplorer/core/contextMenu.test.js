// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/yaml/contextMenu.test.js。
// 仅调整共享JSON模块的导入路径，其余保留原内容。

import assert from "node:assert/strict";
import test from "node:test";

import {
  YAMLContextMenuAction,
  yamlContextMenuCopyText,
  yamlContextMenuDescriptor,
} from "./contextMenu.js";
import { parseYAMLDocuments } from "./document.js";

const LABELS = Object.freeze({
  copyKey: "复制键",
  copyValue: "复制值",
  copyJSONPath: "复制路径",
});

test("builds a YAML preview menu without JSON Pointer", async () => {
  const result = await parseYAMLDocuments("service:\n  token: !secret demo\n");
  const document = result.documents[0];
  const node = document.nodesByPath.get('["service","token"]');

  assert.deepEqual(yamlContextMenuDescriptor(node, LABELS), {
    kind: "yamlPreview",
    nodeID: node.id,
    canCopyKey: true,
    labels: LABELS,
  });
  assert.equal(
    yamlContextMenuCopyText(YAMLContextMenuAction.copyKey, node, document),
    "token"
  );
  assert.equal(
    yamlContextMenuCopyText(YAMLContextMenuAction.copyValue, node, document),
    "!secret demo"
  );
  assert.equal(
    yamlContextMenuCopyText(YAMLContextMenuAction.copyPath, node, document),
    "$.service.token"
  );
});

test("disables copying the key for a YAML document root", async () => {
  const result = await parseYAMLDocuments("enabled: true\n");
  const document = result.documents[0];
  const root = document.root;

  assert.equal(yamlContextMenuDescriptor(root, LABELS).canCopyKey, false);
  assert.equal(
    yamlContextMenuCopyText(YAMLContextMenuAction.copyKey, root, document),
    null
  );
});
