// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/json/columns.test.js。
// 除本来源说明外，保留原模块内容。

import assert from "node:assert/strict";
import test from "node:test";

import {
  columnsForSelection,
  moveColumnSelection,
  nodeIsWithin,
  viewRootForNode,
} from "./columns.js";
import {
  JSONDocumentFormat,
  parseJSONDocument,
} from "./document.js";

const document = (await parseJSONDocument(
  `{"users":[{"name":"Ada","skills":["math","code"]},{"name":"Lin"}],"ready":true}`,
  JSONDocumentFormat.json
)).document;

test("builds Finder-style columns from the selected node lineage", () => {
  const selected = document.nodesByPath.get(JSON.stringify(["users", 0, "skills"]));
  const columns = columnsForSelection(document, selected.id);

  assert.equal(columns.length, 4);
  assert.deepEqual(columns[0].nodes.map(node => node.key), ["users", "ready"]);
  assert.deepEqual(columns[1].nodes.map(node => node.key), [0, 1]);
  assert.deepEqual(columns[2].nodes.map(node => node.key), ["name", "skills"]);
  assert.deepEqual(columns[3].nodes.map(node => node.key), [0, 1]);
});

test("moves through siblings, parents, and the first child with arrow directions", () => {
  const users = document.nodesByPath.get(JSON.stringify(["users"]));
  const firstUser = moveColumnSelection(document, users.id, "right");
  assert.deepEqual(firstUser.path, ["users", 0]);
  assert.deepEqual(moveColumnSelection(document, firstUser.id, "down").path, ["users", 1]);
  assert.equal(moveColumnSelection(document, firstUser.id, "left").id, users.id);
  assert.equal(moveColumnSelection(document, document.root.id, "up").key, "users");
});

test("limits visible columns and keyboard navigation to a selected path segment", () => {
  const users = document.nodesByPath.get(JSON.stringify(["users"]));
  const firstUser = document.nodesByPath.get(JSON.stringify(["users", 0]));
  const skills = document.nodesByPath.get(JSON.stringify(["users", 0, "skills"]));
  const columns = columnsForSelection(document, skills.id, firstUser.id);

  assert.equal(columns.length, 2);
  assert.deepEqual(columns[0].nodes.map(node => node.key), ["name", "skills"]);
  assert.deepEqual(columns[1].nodes.map(node => node.key), [0, 1]);
  assert.equal(moveColumnSelection(document, firstUser.id, "left", firstUser.id).id, firstUser.id);
  assert.equal(moveColumnSelection(document, firstUser.id, "up", firstUser.id).key, "name");
  assert.equal(nodeIsWithin(document, skills, firstUser), true);
  assert.equal(nodeIsWithin(document, users, firstUser), false);
});

test("keeps sibling context when a search result lands on a leaf node", () => {
  const leaf = document.nodesByPath.get(JSON.stringify(["users", 0, "name"]));
  const container = document.nodesByPath.get(JSON.stringify(["users", 0]));

  // 叶子退回父节点，容器仍用自身
  assert.equal(viewRootForNode(document, leaf).id, container.id);
  assert.equal(viewRootForNode(document, container).id, container.id);
  assert.equal(viewRootForNode(document, document.root).id, document.root.id);

  // 落在叶子上时列浏览器会塌成一列一行；退回父节点后兄弟项还在
  assert.deepEqual(
    columnsForSelection(document, leaf.id, leaf.id).map(column =>
      column.nodes.map(node => String(node.key))
    ),
    [["name"]]
  );
  assert.deepEqual(
    columnsForSelection(
      document,
      leaf.id,
      viewRootForNode(document, leaf).id
    ).map(column => column.nodes.map(node => String(node.key))),
    [["name", "skills"]]
  );
});

test("falls back to the document root for top-level leaves", () => {
  const topLevelLeaf = document.nodesByPath.get(JSON.stringify(["ready"]));

  assert.equal(viewRootForNode(document, topLevelLeaf).id, document.root.id);
  assert.equal(viewRootForNode(document, null).id, document.root.id);
  assert.equal(viewRootForNode(null, topLevelLeaf), null);
});
