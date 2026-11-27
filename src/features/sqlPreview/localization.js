// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/sqlPreview/localization.js.
const ENGLISH = {
  create: "Table structure",
  insert: "Rows to insert",
  update: "Fields to update",
  delete: "Rows to delete",
  field: "Field",
  type: "Type",
  constraints: "Constraints",
  inserted: "NEW",
  updated: "NEW VALUE",
  deleted: "MATCHED",
  unchanged: "unchanged",
  unknown: "unknown",
  previousUnknown: "previous unknown",
  condition: "Condition",
  allRows: "No WHERE condition · may affect every row",
  symbolicNote: "Structure preview · no database connection",
  moreColumns: count => `+${count} more fields`,
  moreRows: count => `+${count} more rows`,
  noSchema: "Table definition not found in this document",
};

const CHINESE = {
  create: "表结构",
  insert: "准备插入的行",
  update: "准备更新的字段",
  delete: "准备删除的行",
  field: "字段",
  type: "类型",
  constraints: "约束",
  inserted: "新增",
  updated: "新值",
  deleted: "待删",
  unchanged: "不变",
  unknown: "未知",
  previousUnknown: "旧值未知",
  condition: "条件",
  allRows: "没有 WHERE 条件 · 可能影响全部数据",
  symbolicNote: "结构示意 · 不连接数据库",
  moreColumns: count => `还有 ${count} 个字段`,
  moreRows: count => `还有 ${count} 行`,
  noSchema: "当前文档中没有找到这张表的建表语句",
};

export function sqlPreviewStrings(languages = []) {
  const normalized = Array.isArray(languages) ? languages : [languages];
  return normalized.some(language => String(language || "").toLocaleLowerCase().startsWith("zh"))
    ? CHINESE
    : ENGLISH;
}
