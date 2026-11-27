import assert from "node:assert/strict";
import test from "node:test";
import { resolveHTMLErrorPanelLocalization } from "./errorPanelLocalization.js";

test("localizes the HTML preview error panel in Chinese", () => {
  const simplified = resolveHTMLErrorPanelLocalization("zh-CN");
  const traditional = resolveHTMLErrorPanelLocalization("zh-TW");
  assert.equal(simplified.menuAction, "预览错误面板");
  assert.equal(simplified.repeated(3), "出现 3 次");
  assert.equal(traditional.clear, "清除");
});

test("localizes the HTML preview error panel in French", () => {
  assert.equal(resolveHTMLErrorPanelLocalization("fr-FR").empty, "Aucune erreur d’aperçu n’a été détectée.");
});
