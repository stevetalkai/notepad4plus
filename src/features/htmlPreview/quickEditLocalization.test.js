import assert from "node:assert/strict";
import test from "node:test";
import { resolveHTMLQuickEditLocalization } from "./quickEditLocalization.js";

test("localizes HTML quick edit for simplified and traditional Chinese", () => {
  assert.equal(resolveHTMLQuickEditLocalization("zh-CN").menuAction, "HTML 快捷编辑");
  assert.equal(resolveHTMLQuickEditLocalization("zh-TW").actions["insert.viewport"], "手機版面");
});

test("localizes HTML quick edit in French", () => {
  const localization = resolveHTMLQuickEditLocalization(["fr-FR", "en-US"]);
  assert.equal(localization.title, "Modification HTML rapide");
  assert.equal(localization.actions["wrap.comment"], "Commentaire");
});
