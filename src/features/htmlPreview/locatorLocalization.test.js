import assert from "node:assert/strict";
import test from "node:test";
import { resolveHTMLLocatorLocalization } from "./locatorLocalization.js";

test("localizes HTML preview location for Chinese interfaces", () => {
  assert.equal(resolveHTMLLocatorLocalization("zh-CN").menuAction, "预览与代码互相定位");
  assert.match(resolveHTMLLocatorLocalization("zh-TW").menuDescription, /醒目提示/u);
});

test("localizes HTML preview location in German", () => {
  assert.equal(resolveHTMLLocatorLocalization("de-DE").menuAction, "Vorschau und Code verknüpfen");
});
