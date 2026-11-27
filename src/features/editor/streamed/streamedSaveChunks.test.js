import test from "node:test";
import assert from "node:assert/strict";
import { readSnapshotChunks, SAVE_CHUNK_CODE_UNITS } from "./streamedSaveChunks.js";

function snapshotOf(pieces) {
  const queue = [...pieces];
  return { read: () => (queue.length > 0 ? queue.shift() : null) };
}

function isHigh(code) {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLow(code) {
  return code >= 0xdc00 && code <= 0xdfff;
}

function assertNoSplitSurrogates(chunks) {
  for (const chunk of chunks.slice(0, -1)) {
    assert.equal(isHigh(chunk.charCodeAt(chunk.length - 1)), false, "块末尾不能是高位代理");
  }
  for (const chunk of chunks.slice(1)) {
    assert.equal(isLow(chunk.charCodeAt(0)), false, "块开头不能是低位代理");
  }
}

test("默认块大小落在 1–4M 码元之间", () => {
  assert.ok(SAVE_CHUNK_CODE_UNITS >= 1024 * 1024 && SAVE_CHUNK_CODE_UNITS <= 4 * 1024 * 1024);
});

test("空文档不产出任何块", () => {
  assert.deepEqual([...readSnapshotChunks(snapshotOf([]))], []);
  assert.deepEqual([...readSnapshotChunks(snapshotOf(["", ""]))], []);
});

test("小片段合并，大片段切开；拼回与原文一致且块大小有界", () => {
  const pieces = ["abc", "defgh", "i".repeat(25), "jk", "lmnopqrstu"];
  const chunks = [...readSnapshotChunks(snapshotOf(pieces), 8)];
  assert.equal(chunks.join(""), pieces.join(""));
  for (const chunk of chunks.slice(0, -1)) {
    assert.ok(chunk.length >= 7 && chunk.length <= 8, `非最后一块长度 ${chunk.length}`);
  }
  assert.ok(chunks.at(-1).length > 0 && chunks.at(-1).length <= 8);
});

test("代理对恰好落在块边界时不被切开（片段内与跨片段）", () => {
  const emoji = "😀"; // 2 个码元
  // 第 8 个码元是高位代理：必须留给下一块。
  const text = "abcdefg" + emoji + "hij" + emoji.repeat(10);
  for (const pieces of [[text], text.split(""), [text.slice(0, 7), text.slice(7, 8), text.slice(8)]]) {
    const chunks = [...readSnapshotChunks(snapshotOf(pieces), 8)];
    assert.equal(chunks.join(""), text);
    assertNoSplitSurrogates(chunks);
    for (const chunk of chunks) {
      assert.ok(chunk.length <= 8);
    }
  }
});

test("全是 emoji 时每块都是完整代理对", () => {
  const text = "😀".repeat(50);
  const chunks = [...readSnapshotChunks(snapshotOf([text]), 5)];
  assert.equal(chunks.join(""), text);
  assertNoSplitSurrogates(chunks);
  for (const chunk of chunks) {
    assert.equal(chunk.length % 2, 0);
  }
});

test("开头的 BOM（U+FEFF）原样保留在第一块", () => {
  const chunks = [...readSnapshotChunks(snapshotOf(["﻿", "hello", " world"]), 4)];
  assert.equal(chunks[0].charCodeAt(0), 0xfeff);
  assert.equal(chunks.join(""), "﻿hello world");
});

test("非法块大小直接报错", () => {
  assert.throws(() => [...readSnapshotChunks(snapshotOf(["a"]), 1)]);
});
