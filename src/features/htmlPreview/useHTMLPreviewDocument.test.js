import assert from "node:assert/strict";
import test from "node:test";
import {
  installHTMLPreviewDocument,
  writeHTMLPreviewDocument,
} from "./useHTMLPreviewDocument.js";

test("writes enhanced HTML into the iframe document", () => {
  const calls = [];
  const iframe = {
    contentDocument: {
      open: () => calls.push("open"),
      write: html => calls.push(["write", html]),
      close: () => calls.push("close"),
    },
  };

  assert.equal(writeHTMLPreviewDocument(iframe, "<h1>预览</h1>"), true);
  assert.deepEqual(calls, [
    "open",
    ["write", "<h1>预览</h1>"],
    "close",
  ]);
});

test("returns false when the iframe document is unavailable", () => {
  assert.equal(writeHTMLPreviewDocument(null, "<main>Preview</main>"), false);
  assert.equal(writeHTMLPreviewDocument({}, "<main>Preview</main>"), false);
});

test("retries once when WebKit exposes the iframe document after load", () => {
  const listeners = new Map();
  const writes = [];
  const iframe = {
    contentDocument: null,
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: (type, listener) => {
      if (listeners.get(type) === listener) listeners.delete(type);
    },
  };
  const dispose = installHTMLPreviewDocument(iframe, "<main>Ready</main>");

  iframe.contentDocument = {
    open: () => writes.push("open"),
    write: html => writes.push(html),
    close: () => writes.push("close"),
  };
  listeners.get("load")();
  listeners.get("load")();

  assert.deepEqual(writes, ["open", "<main>Ready</main>", "close"]);
  dispose();
  assert.equal(listeners.has("load"), false);
});
