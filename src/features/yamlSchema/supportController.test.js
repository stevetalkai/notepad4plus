// Source: main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0 WebApp/src/yaml/supportController.test.js
import assert from "node:assert/strict";
import test from "node:test";

import { createYAMLSupportController } from "./supportController.js";

test("loads and configures YAML support only on first use", async () => {
  let loadCount = 0;
  let configureCount = 0;
  const configured = { dispose() {} };
  const controller = createYAMLSupportController(async () => {
    loadCount += 1;
    return {
      configureYAMLSupport(monaco) {
        configureCount += 1;
        assert.equal(monaco.id, "monaco");
        return configured;
      },
    };
  });

  assert.equal(loadCount, 0);
  const [first, second] = await Promise.all([
    controller.ensure({ id: "monaco" }),
    controller.ensure({ id: "monaco" }),
  ]);

  assert.equal(first, configured);
  assert.equal(second, configured);
  assert.equal(loadCount, 1);
  assert.equal(configureCount, 1);
});

test("disposes support that finishes loading after the controller is disposed", async () => {
  let finishLoading;
  let disposeCount = 0;
  const controller = createYAMLSupportController(() => new Promise((resolve) => {
    finishLoading = resolve;
  }));
  const pending = controller.ensure({});

  controller.dispose();
  finishLoading({
    configureYAMLSupport() {
      return {
        dispose() {
          disposeCount += 1;
        },
      };
    },
  });

  assert.equal(await pending, null);
  assert.equal(disposeCount, 1);
  assert.equal(await controller.ensure({}), null);
});

test("updates YAML options through the configured instance", async () => {
  const updates = [];
  const controller = createYAMLSupportController(async () => ({
    configureYAMLSupport() {
      return {
        update(options) {
          updates.push(options);
        },
        dispose() {},
      };
    },
  }));

  const customTagOptions = { customTags: ["!Ref scalar"] };
  await controller.update({}, customTagOptions);
  await controller.update({}, { isKubernetes: true });

  assert.deepEqual(updates, [
    customTagOptions,
    { isKubernetes: true },
  ]);
});
