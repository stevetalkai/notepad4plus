// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/yaml/document.test.js。
// 仅调整共享JSON模块的导入路径，其余保留原内容。

import test from "node:test";
import assert from "node:assert/strict";

import {
  copyableYAMLNodeValue,
  findYAMLNodeAtOffset,
  parseYAMLDocuments,
} from "./document.js";

const SAMPLE = `# shared settings
defaults: &base
  enabled: true # inline note
  retries: 3
service:
  name: api
  inherited: *base
  token: !secret abc
---
kind: ConfigMap
metadata:
  name: example
`;

test("indexes mappings, sequences, scalars, and multiple YAML documents", async () => {
  const result = await parseYAMLDocuments(SAMPLE);

  assert.equal(result.ok, true);
  assert.equal(result.documents.length, 2);
  assert.equal(result.documents[0].root.type, "object");
  assert.equal(result.documents[0].nodesByPath.get('["service","name"]').value, "api");
  assert.equal(result.documents[1].nodesByPath.get('["metadata","name"]').value, "example");
});

test("keeps YAML comments, tags, anchors, and aliases as node metadata", async () => {
  const result = await parseYAMLDocuments(SAMPLE);
  const first = result.documents[0];
  const defaults = first.nodesByPath.get('["defaults"]');
  const enabled = first.nodesByPath.get('["defaults","enabled"]');
  const inherited = first.nodesByPath.get('["service","inherited"]');
  const token = first.nodesByPath.get('["service","token"]');

  assert.equal(defaults.yaml.anchor, "&base");
  assert.deepEqual(defaults.yaml.comments, ["shared settings"]);
  assert.deepEqual(enabled.yaml.comments, ["inline note"]);
  assert.equal(inherited.type, "alias");
  assert.equal(inherited.yaml.alias, "*base");
  assert.equal(token.yaml.tag, "!secret");
  assert.match(copyableYAMLNodeValue(defaults, first), /^&base\n {2}enabled:/u);
  assert.equal(copyableYAMLNodeValue(inherited, first), "*base");
  assert.equal(copyableYAMLNodeValue(token, first), "!secret abc");
});

test("maps an editor offset to the correct YAML document and node", async () => {
  const result = await parseYAMLDocuments(SAMPLE);
  const offset = SAMPLE.indexOf("example");
  const match = findYAMLNodeAtOffset(result.documents, offset);

  assert.equal(match.document.documentIndex, 1);
  assert.deepEqual(match.node.path, ["metadata", "name"]);
});

test("returns a source offset for invalid YAML", async () => {
  const result = await parseYAMLDocuments("items:\n  - good\n broken: value\n");

  assert.equal(result.ok, false);
  assert.equal(result.documents.length, 0);
  assert.equal(Number.isInteger(result.error.offset), true);
  assert.ok(result.error.length >= 1);
});
