import assert from "node:assert/strict";
import test from "node:test";
import { isSQLModel, parseSQLTablePreviews } from "./parser.js";

test("只把 SQL 模型识别为可预览文档", () => {
  assert.equal(isSQLModel({ getLanguageId: () => "sql" }), true);
  for (const language of ["plaintext", "markdown", "json", "yaml", "javascript", "html"]) {
    assert.equal(isSQLModel({ getLanguageId: () => language }), false, language);
  }
  assert.equal(isSQLModel(null), false);
});

test("解析 CREATE TABLE 的字段、类型和约束", () => {
  const source = `
    CREATE TABLE IF NOT EXISTS users (
      id BIGINT PRIMARY KEY,
      name VARCHAR(80) NOT NULL,
      email TEXT UNIQUE,
      enabled BOOLEAN DEFAULT TRUE
    );
  `;
  const [preview] = parseSQLTablePreviews(source);

  assert.equal(preview.kind, "create");
  assert.equal(preview.tableName, "users");
  assert.deepEqual(preview.columns.map(column => column.name), ["id", "name", "email", "enabled"]);
  assert.equal(preview.columns[1].type, "VARCHAR(80)");
  assert.deepEqual(preview.columns[0].constraints, ["PK"]);
  assert.deepEqual(preview.columns[3].constraints, ["DEFAULT TRUE"]);
  assert.equal(source.slice(preview.tableRange.start, preview.tableRange.end), "users");
});

test("INSERT 使用同一文档中的建表结构并保留多行数据", () => {
  const source = `
    CREATE TABLE notes (id INTEGER, title TEXT, body TEXT);
    INSERT INTO notes (id, title, body) VALUES
      (1, '第一条', '分号;仍在字符串里'),
      (2, '第二条', NULL);
  `;
  const previews = parseSQLTablePreviews(source);
  const insert = previews.find(preview => preview.kind === "insert");

  assert.deepEqual(insert.columns.map(column => column.name), ["id", "title", "body"]);
  assert.equal(insert.rows.length, 2);
  assert.deepEqual(insert.rows[0], ["1", "'第一条'", "'分号;仍在字符串里'"]);
});

test("DELETE 显示条件，没有 WHERE 时标记全部行风险", () => {
  const previews = parseSQLTablePreviews(`
    DELETE FROM users WHERE status = 'inactive';
    DELETE FROM audit_logs;
  `);

  assert.equal(previews[0].kind, "delete");
  assert.equal(previews[0].condition, "status = 'inactive'");
  assert.equal(previews[0].dangerous, false);
  assert.equal(previews[1].dangerous, true);
});

test("UPDATE 显示修改字段和新值，没有 WHERE 时标记全部行风险", () => {
  const source = `
    CREATE TABLE users (id BIGINT PRIMARY KEY, name TEXT, score INTEGER);
    UPDATE users SET name = '小王', score = score + 1 WHERE id = 7;
    UPDATE users SET score = 0;
  `;
  const updates = parseSQLTablePreviews(source).filter(preview => preview.kind === "update");

  assert.deepEqual(updates[0].columns.map(column => column.name), ["id", "name", "score"]);
  assert.deepEqual(updates[0].assignments, [
    { column: "name", value: "'小王'" },
    { column: "score", value: "score + 1" },
  ]);
  assert.equal(updates[0].condition, "id = 7");
  assert.equal(updates[0].dangerous, false);
  assert.equal(updates[1].dangerous, true);
});

test("支持带引号和命名空间的表名", () => {
  const source = 'UPDATE "main".[user profile] SET `display name` = \'A\' WHERE id = 1;';
  const [preview] = parseSQLTablePreviews(source);

  assert.equal(preview.tableName, '"main".[user profile]');
  assert.deepEqual(preview.assignments, [{ column: "`display name`", value: "'A'" }]);
});

test("SELECT 和普通文本不会产生表预览", () => {
  assert.deepEqual(parseSQLTablePreviews("SELECT * FROM users;"), []);
  assert.deepEqual(parseSQLTablePreviews("这是一段普通文档内容"), []);
});

test("表名和字段名中的数字不会被截断", () => {
  const source = `
    CREATE TABLE orders2024 (id BIGINT PRIMARY KEY, item1 VARCHAR(40), md5 CHAR(32));
    INSERT INTO orders2024 (id, item1, md5) VALUES (1, 'a', 'b');
  `;
  const [createPreview, insertPreview] = parseSQLTablePreviews(source);

  assert.equal(createPreview.tableName, "orders2024");
  assert.deepEqual(
    createPreview.columns.map(column => column.name),
    ["id", "item1", "md5"]
  );
  assert.equal(
    source.slice(createPreview.tableRange.start, createPreview.tableRange.end),
    "orders2024"
  );

  // 带数字的表名仍要能关联到同一文档里的建表结构
  assert.equal(insertPreview.tableName, "orders2024");
  assert.equal(insertPreview.columns[1].type, "VARCHAR(40)");
  assert.deepEqual(insertPreview.rows, [["1", "'a'", "'b'"]]);
});

test("数字开头的字面量不会被当成标识符", () => {
  const source = "CREATE TABLE t1 (c1 INT8, c2 DECIMAL(10,2));";
  const [preview] = parseSQLTablePreviews(source);

  assert.equal(preview.tableName, "t1");
  assert.deepEqual(preview.columns.map(column => column.name), ["c1", "c2"]);
  assert.deepEqual(preview.columns.map(column => column.type), ["INT8", "DECIMAL(10,2)"]);
});
