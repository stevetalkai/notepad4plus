import assert from "node:assert/strict";
import test from "node:test";
import { sqlPreviewStrings } from "./localization.js";

test("简体中文界面使用中文 SQL 预览文字", () => {
  const strings = sqlPreviewStrings(["zh-Hans", "en"]);
  assert.equal(strings.update, "准备更新的字段");
  assert.equal(strings.previousUnknown, "旧值未知");
  assert.equal(strings.allRows, "没有 WHERE 条件 · 可能影响全部数据");
  assert.equal(strings.symbolicNote, "结构示意 · 不连接数据库");
});

test("其他界面语言使用完整英文文字", () => {
  const strings = sqlPreviewStrings(["fr"]);
  assert.equal(strings.update, "Fields to update");
  assert.equal(strings.previousUnknown, "previous unknown");
  assert.equal(strings.symbolicNote, "Structure preview · no database connection");
});
