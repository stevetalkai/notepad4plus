// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/json/relatedValues.test.js。
// 除本来源说明外，保留原模块内容。

import assert from "node:assert/strict";
import test from "node:test";

import {
  JSONDocumentFormat,
  parseJSONDocument,
} from "./document.js";
import {
  RELATED_VALUES_COPY_LIMIT,
  inspectRelatedValues,
} from "./relatedValues.js";

const document = (await parseJSONDocument(
  `{
    "users": [
      {"profile":{"age":36,"city":"London"}},
      {"profile":{"age":null,"city":"Shanghai"}},
      {"profile":{"city":"Tokyo"}},
      {"profile":{"age":"unknown","city":"Paris"}}
    ]
  }`,
  JSONDocumentFormat.json
)).document;

test("compares the same property across array items", () => {
  const selected = document.nodesByPath.get(JSON.stringify(["users", 0, "profile", "age"]));
  const related = inspectRelatedValues(document, selected);

  assert.equal(related.pattern, "$.users[*].profile.age");
  assert.equal(related.totalCount, 4);
  assert.equal(related.presentCount, 3);
  assert.equal(related.missingCount, 1);
  assert.equal(related.nullCount, 1);
  assert.deepEqual({ ...related.typeCounts }, { number: 1, null: 1, string: 1 });
  assert.equal(related.uniqueCount, 3);
  assert.deepEqual(related.copyValues, ["36", "null", "unknown"]);
});

test("does not show related values when the selected path has no array index", () => {
  const users = document.nodesByPath.get(JSON.stringify(["users"]));
  assert.equal(inspectRelatedValues(document, users), null);
});

test("shows related values only for scalar selections", () => {
  const profile = document.nodesByPath.get(JSON.stringify(["users", 0, "profile"]));
  assert.equal(inspectRelatedValues(document, profile), null);
});

test("reports the full unique count while limiting displayed samples", async () => {
  const values = Array.from({ length: 10 }, (_, index) => ({ value: index }));
  const parsed = await parseJSONDocument(JSON.stringify({ values }), JSONDocumentFormat.json);
  const selected = parsed.document.nodesByPath.get(JSON.stringify(["values", 0, "value"]));
  const related = inspectRelatedValues(parsed.document, selected);

  assert.equal(related.uniqueCount, 10);
  assert.equal(related.samples.length, 8);
  assert.deepEqual(related.copyValues, values.map(({ value }) => String(value)));
});

test("limits copied related values to 1000 unique items", async () => {
  const values = Array.from(
    { length: RELATED_VALUES_COPY_LIMIT + 5 },
    (_, index) => ({ value: `value-${index}` })
  );
  const parsed = await parseJSONDocument(JSON.stringify({ values }), JSONDocumentFormat.json);
  const selected = parsed.document.nodesByPath.get(JSON.stringify(["values", 0, "value"]));
  const related = inspectRelatedValues(parsed.document, selected);

  assert.equal(related.uniqueCount, RELATED_VALUES_COPY_LIMIT + 5);
  assert.equal(related.copyValues.length, RELATED_VALUES_COPY_LIMIT);
  assert.equal(related.copyValues.at(-1), "value-999");
});
