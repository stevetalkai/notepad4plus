import assert from "node:assert/strict";
import test from "node:test";
import { resolveHTMLOutlineLocalization } from "./outlineLocalization.js";

test("localizes the HTML structure panel in Chinese", () => {
  assert.equal(resolveHTMLOutlineLocalization("zh-CN").menuAction, "HTML 结构目录");
  assert.equal(resolveHTMLOutlineLocalization("zh-TW").line(8), "第 8 行");
});

test("localizes the HTML structure panel in Japanese", () => {
  assert.equal(resolveHTMLOutlineLocalization("ja-JP").title, "HTML 構造");
});
