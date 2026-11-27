import assert from "node:assert/strict";
import test from "node:test";
import { registerMarkerDataProvider } from "monaco-marker-data-provider";

import { createYAMLMonacoFacade } from "./monacoFacade.js";

test("adapts the Monaco 0.54 worker API only on the YAML facade", async () => {
  const messages = [];
  const worker = {
    postMessage(message) {
      messages.push(message);
    },
  };
  let coreWorkerOptions = null;
  const monaco = {
    editor: {
      createWebWorker(options) {
        coreWorkerOptions = options;
        return "yaml-proxy";
      },
    },
  };
  const originalCreateWebWorker = monaco.editor.createWebWorker;
  const environment = {
    getWorker(moduleID, label) {
      assert.equal(moduleID, "workerMain.js");
      assert.equal(label, "yaml");
      return worker;
    },
  };

  const facade = createYAMLMonacoFacade(monaco, environment);
  assert.equal(facade.editor.createWebWorker({
    label: "yaml",
    createData: { validate: true },
  }), "yaml-proxy");

  assert.equal(monaco.editor.createWebWorker, originalCreateWebWorker);
  assert.notEqual(facade.editor.createWebWorker, originalCreateWebWorker);
  assert.equal(await coreWorkerOptions.worker, worker);
  assert.deepEqual(messages, ["ignore", { validate: true }]);
});

test("bulk revalidation in the YAML dependency only visits current YAML models", async () => {
  const subscription = () => ({ dispose() {} });
  const models = ["json", "yaml", "plaintext"].map(language => ({
    language,
    getLanguageId() { return this.language; },
    getVersionId: () => 1,
    isDisposed: () => false,
    onDidChangeContent: subscription,
  }));
  const monaco = {
    editor: {
      getModels: () => models,
      createWebWorker() {},
      setModelMarkers() {},
      onDidCreateModel: subscription,
      onWillDisposeModel: subscription,
      onDidChangeModelLanguage: subscription,
    },
  };
  const validated = [];
  const provider = registerMarkerDataProvider(createYAMLMonacoFacade(monaco), "yaml", {
    owner: "yaml",
    provideMarkerData(model) {
      validated.push(model);
      return [];
    },
  });
  try {
    validated.length = 0;
    await provider.revalidate();
    assert.deepEqual(validated, [models[1]]);
    models[1].language = "plaintext";
    models[2].language = "yaml";
    validated.length = 0;
    await provider.revalidate();
    assert.deepEqual(validated, [models[2]]);
    assert.equal(monaco.editor.getModels().length, 3);
  } finally {
    provider.dispose();
  }
});
