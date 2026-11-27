import assert from "node:assert/strict";
import test from "node:test";
import {
  htmlInspectionIssueMessage,
  resolveHTMLInspectionLocalization,
} from "./inspectionLocalization.js";

test("resolves Simplified Chinese HTML tool and inspection labels", () => {
  const localization = resolveHTMLInspectionLocalization(["zh-CN"]);

  assert.equal(localization.toolsTitle, "HTML 工具");
  assert.equal(localization.inspectAction, "HTML 问题检查");
  assert.equal(localization.linkedTagAction, "成对标签同步");
  assert.equal(localization.resourceAction, "本地资源检查");
  assert.equal(localization.resourceChecks.resourceAvailability, "引用文件是否存在");
  assert.equal(localization.checks.structure, "标签结构");
  assert.equal(
    htmlInspectionIssueMessage({ code: "duplicate-id", values: { id: "card", firstLine: 2 } }, localization),
    "ID“card”与第 2 行的 ID 重复。"
  );
});

test("falls back to English for unsupported languages", () => {
  const localization = resolveHTMLInspectionLocalization(["ar"]);

  assert.equal(localization.toolsTitle, "HTML tools");
  assert.equal(localization.checks.identifiers, "IDs and page links");
  assert.equal(localization.resourceAction, "Inspect local resources");
});

test("explains local resource problems in Simplified Chinese", () => {
  const localization = resolveHTMLInspectionLocalization(["zh-CN"]);

  assert.equal(
    htmlInspectionIssueMessage({ code: "resource-missing", values: { path: "images/cover.png" } }, localization),
    "本地文件“images/cover.png”不存在。"
  );
});
