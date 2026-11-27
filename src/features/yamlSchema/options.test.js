// Source: main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0 WebApp/src/yaml/options.test.js
import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_YAML_OPTIONS,
  createDefaultYAMLOptions,
} from "./options.js";

test("enables YAML editing assistance without remote schema requests", () => {
  const options = createDefaultYAMLOptions();

  assert.equal(options.completion, true);
  assert.equal(options.hover, true);
  assert.equal(options.hoverAnchor, true);
  assert.equal(options.validate, true);
  assert.equal(options.format.enable, true);
  assert.equal(options.yamlVersion, "1.2");
  assert.equal(options.enableSchemaRequest, false);
  assert.deepEqual(options.schemas, []);
  assert.deepEqual(options.customTags, []);
});

test("returns independent mutable arrays for future per-document options", () => {
  const first = createDefaultYAMLOptions();
  const second = createDefaultYAMLOptions();

  first.schemas.push({ uri: "test", fileMatch: [] });
  first.customTags.push("!secret scalar");

  assert.deepEqual(second.schemas, []);
  assert.deepEqual(second.customTags, []);
  assert.deepEqual(DEFAULT_YAML_OPTIONS.schemas, []);
  assert.deepEqual(DEFAULT_YAML_OPTIONS.customTags, []);
});
