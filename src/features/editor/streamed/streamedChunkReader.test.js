import test from "node:test";
import assert from "node:assert/strict";
import { readStreamedText } from "./streamedChunkReader.js";

// 模拟本地服务器：可设定单次最多返回的字节数（模拟 32MiB 截短）。
function makeFetchRange(bytes, { maxResponseBytes = Infinity, calls = [] } = {}) {
  return async (start, endInclusive) => {
    calls.push([start, endInclusive]);
    const end = Math.min(endInclusive, start + maxResponseBytes - 1, bytes.length - 1);
    return { bytes: bytes.subarray(start, end + 1), total: bytes.length };
  };
}

async function readAll(bytes, options = {}) {
  const pieces = [];
  const progress = [];
  const result = await readStreamedText({
    fetchRange: makeFetchRange(bytes, options),
    totalBytes: bytes.length,
    chunkBytes: options.chunkBytes ?? 4,
    encodingLabel: options.encodingLabel ?? "utf-8",
    onText: text => pieces.push(text),
    onProgress: (loaded, total) => progress.push([loaded, total]),
    minTextChunkChars: options.minTextChunkChars ?? 1,
    maxTextChunkChars: options.maxTextChunkChars ?? 1024,
    signal: options.signal,
  });
  return { text: pieces.join(""), pieces, progress, result };
}

test("UTF-8 多字节字符跨段时完整解码", async () => {
  const source = "中文😀abc\n日志行";
  const bytes = new TextEncoder().encode(source);
  // 每段 1–5 字节，必然把 3 字节汉字和 4 字节 emoji 切开。
  for (const chunkBytes of [1, 2, 3, 5]) {
    const { text } = await readAll(bytes, { chunkBytes });
    assert.equal(text, source, `chunkBytes=${chunkBytes}`);
  }
});

test("GBK 编码按标签解码", async () => {
  // “中文”的 GBK 编码
  const bytes = new Uint8Array([0xd6, 0xd0, 0xce, 0xc4, 0x0a, 0x41]);
  const { text } = await readAll(bytes, { encodingLabel: "gbk", chunkBytes: 1 });
  assert.equal(text, "中文\nA");
});

test("Latin-1 的每个字节保留原码值，Windows-1252 的 0x80 仍是欧元符号", async () => {
  const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);
  const { text } = await readAll(bytes, { encodingLabel: "iso-8859-1", chunkBytes: 31 });
  assert.deepEqual(Array.from(text, char => char.charCodeAt(0)), Array.from(bytes));
  const windows = await readAll(Uint8Array.of(0x80), { encodingLabel: "windows-1252" });
  assert.equal(windows.text, "€");
});

test("后续区间的无效字节或文件末尾的半个字符必须使整次加载失败", async () => {
  const ascii = new Uint8Array(4 * 1024 * 1024).fill(0x41);
  const bytes = new Uint8Array(ascii.length + 4);
  bytes.set(ascii);
  bytes.set([0xd6, 0xd0, 0xce, 0xc4], ascii.length);
  await assert.rejects(readAll(bytes, { chunkBytes: ascii.length }), /invalidTextEncoding/);
  await assert.rejects(readAll(Uint8Array.of(0xe4, 0xb8)), /invalidTextEncoding/);
  const { text } = await readAll(new TextEncoder().encode("正文�"));
  assert.equal(text, "正文�");
});

test("UTF-8 BOM 被去掉", async () => {
  const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("hello")]);
  const { text } = await readAll(bytes, { chunkBytes: 2 });
  assert.equal(text, "hello");
});

test("UTF-16LE 带 BOM 跨段解码", async () => {
  const bytes = new Uint8Array([0xff, 0xfe, 0x2d, 0x4e, 0x41, 0x00]); // BOM + “中” + “A”
  const { text } = await readAll(bytes, { encodingLabel: "utf-16le", chunkBytes: 3 });
  assert.equal(text, "中A");
});

test("服务器截短区间时按实际返回的字节数推进", async () => {
  const source = "0123456789abcdefghij";
  const bytes = new TextEncoder().encode(source);
  const calls = [];
  const { text } = await readAll(bytes, { chunkBytes: 8, maxResponseBytes: 3, calls });
  assert.equal(text, source);
  assert.deepEqual(calls.slice(0, 3), [[0, 7], [3, 10], [6, 13]]);
});

test("返回 0 字节时报错而不是死循环", async () => {
  await assert.rejects(
    readStreamedText({
      fetchRange: async () => ({ bytes: new Uint8Array(0), total: 10 }),
      totalBytes: 10,
      chunkBytes: 4,
      encodingLabel: "utf-8",
      onText: () => {},
    }),
    /returned no data/
  );
});

test("取消后抛出 AbortError 且不再请求", async () => {
  const controller = new AbortController();
  const bytes = new TextEncoder().encode("abcdefghijklmnop");
  const calls = [];
  const fetchRange = async (start, end) => {
    calls.push(start);
    if (calls.length === 2) {
      controller.abort();
    }
    return makeFetchRange(bytes)(start, end);
  };
  await assert.rejects(
    readStreamedText({
      fetchRange,
      totalBytes: bytes.length,
      chunkBytes: 4,
      encodingLabel: "utf-8",
      onText: () => {},
      signal: controller.signal,
    }),
    error => error.name === "AbortError"
  );
  assert.equal(calls.length, 2);
});

test("进度回调从 0 开始、逐段递增并以总长结束", async () => {
  const bytes = new TextEncoder().encode("0123456789");
  const { progress } = await readAll(bytes, { chunkBytes: 4 });
  assert.deepEqual(progress, [[0, 10], [4, 10], [8, 10], [10, 10]]);
});

test("空文件不发请求、不产出文本", async () => {
  const calls = [];
  const { pieces, progress, result } = await readAll(new Uint8Array(0), { calls });
  assert.equal(calls.length, 0);
  assert.deepEqual(pieces, []);
  assert.deepEqual(progress, [[0, 0]]);
  assert.equal(result.characterCount, 0);
});

test("文本按上下限合并与切分，且不拆开代理对", async () => {
  const source = "a😀".repeat(50);
  const bytes = new TextEncoder().encode(source);
  const { text, pieces } = await readAll(bytes, {
    chunkBytes: 64,
    minTextChunkChars: 20,
    maxTextChunkChars: 7,
  });
  assert.equal(text, source);
  for (const piece of pieces) {
    assert.ok(piece.length <= 7);
    const last = piece.charCodeAt(piece.length - 1);
    assert.ok(!(last >= 0xd800 && last <= 0xdbff), "块末尾不应是高位代理");
  }
});

test("文件在加载中被截短时以服务器报告的总长为准", async () => {
  const bytes = new TextEncoder().encode("abcdef");
  const pieces = [];
  const result = await readStreamedText({
    fetchRange: async (start, end) => ({ bytes: bytes.subarray(start, Math.min(end, 5) + 1), total: 6 }),
    totalBytes: 10,
    chunkBytes: 4,
    encodingLabel: "utf-8",
    onText: text => pieces.push(text),
    minTextChunkChars: 1,
  });
  assert.equal(pieces.join(""), "abcdef");
  assert.equal(result.bytesRead, 6);
});
