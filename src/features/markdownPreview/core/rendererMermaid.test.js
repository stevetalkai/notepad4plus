import test from "node:test";
import assert from "node:assert/strict";
import { renderMermaidDiagrams } from "./renderer.js";

test("ordinary Markdown safely skips diagram rendering when no Mermaid block is present", async () => {
  assert.equal(await renderMermaidDiagrams(null), undefined);
  let queried = false;
  assert.equal(await renderMermaidDiagrams({
    querySelectorAll(selector) {
      assert.equal(selector, "pre > code.language-mermaid");
      queried = true;
      return [];
    },
  }), undefined);
  assert.equal(queried, true);
});
