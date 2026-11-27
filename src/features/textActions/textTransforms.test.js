import assert from "node:assert/strict";
import test from "node:test";

import {
  applyTextTransform,
  TEXT_TRANSFORM_MAX_CHARACTERS,
  TEXT_TRANSFORM_MAX_LINES,
  TEXT_TRANSFORMS,
} from "./applyTextTransform.js";
import { md5, sha256 } from "./hashes.js";
import {
  joinLinesWithCommas,
  removeDuplicateLines,
  removeEmptyLines,
  sortLinesAscending,
  sortLinesDescending,
  trimTrailingWhitespace,
} from "./lineTransforms.js";
import {
  TextTransformError,
  base64Decode,
  base64Encode,
  convertTimestamp,
  generateUUID,
  htmlDecode,
  htmlEncode,
  jsonEscape,
  jsonUnescape,
  toCamelCase,
  toConstantCase,
  toKebabCase,
  toSnakeCase,
  toTitleCase,
  unicodeEscape,
  unicodeUnescape,
  urlDecode,
  urlEncode,
} from "./stringTransforms.js";

test("converts identifier cases while keeping surrounding text", () => {
  assert.equal(toCamelCase("user_name"), "userName");
  assert.equal(toCamelCase("XMLHttpRequest"), "xmlHttpRequest");
  assert.equal(toSnakeCase("userName, orderID"), "user_name, order_id");
  assert.equal(toKebabCase("user_name"), "user-name");
  assert.equal(toConstantCase("maxRetryCount"), "MAX_RETRY_COUNT");
  assert.equal(toTitleCase("hello WORLD 你好"), "Hello World 你好");
});

test("Base64 round-trips UTF-8 and accepts pasted variants", () => {
  assert.equal(base64Encode("你好, notePad"), "5L2g5aW9LCBub3RlUGFk");
  assert.equal(base64Decode("5L2g5aW9LCBub3RlUGFk"), "你好, notePad");
  assert.equal(base64Decode("aGk"), "hi");
  assert.equal(base64Decode("aGk\n=="), "hi");
  assert.equal(base64Decode("PDw_Pz8-Pg"), "<<???>>", "URL-safe alphabet without padding");
  assert.throws(() => base64Decode("not base64!"), TextTransformError);
  assert.throws(() => base64Decode("/w=="), TextTransformError, "bytes that are not UTF-8 text");
});

test("URL, HTML, Unicode and JSON string conversions", () => {
  assert.equal(urlEncode("a b&c=中"), "a%20b%26c%3D%E4%B8%AD");
  assert.equal(urlDecode("a%20b%26c%3D%E4%B8%AD"), "a b&c=中");
  assert.throws(() => urlDecode("%E4%B8"), TextTransformError);

  assert.equal(htmlEncode(`<a href="x">'&'</a>`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
  assert.equal(htmlDecode("&lt;b&gt; &#20013; &#x1F600; &copy; &unknown;"), "<b> 中 😀 © &unknown;");

  assert.equal(unicodeEscape("a中😀"), "a\\u4e2d\\ud83d\\ude00");
  assert.equal(unicodeUnescape("a\\u4e2d\\ud83d\\ude00 \\u{1F600}"), "a中😀 😀");

  assert.equal(jsonEscape("line \"1\"\n\ttab"), "line \\\"1\\\"\\n\\ttab");
  assert.equal(jsonUnescape("line \\\"1\\\"\\n"), "line \"1\"\n");
  assert.equal(jsonUnescape("\"quoted\\u4e2d\""), "quoted中");
  assert.throws(() => jsonUnescape("bad \\q"), TextTransformError);
});

test("timestamps convert both ways in local time", () => {
  const seconds = Math.floor(new Date(2024, 9, 31, 10, 40, 5).getTime() / 1000);
  assert.equal(convertTimestamp(String(seconds)), "2024-10-31 10:40:05");
  assert.equal(convertTimestamp(` ${seconds * 1000 + 7} `), "2024-10-31 10:40:05.007");
  assert.equal(convertTimestamp("2024-10-31 10:40:05"), String(seconds));
  assert.equal(convertTimestamp("2024/10/31 10:40:05.007"), String(seconds * 1000 + 7));
  assert.equal(convertTimestamp("1970-01-01T00:00:10Z"), "10");
  assert.throws(() => convertTimestamp("2024-02-30"), TextTransformError);
  assert.throws(() => convertTimestamp("hello"), TextTransformError);
});

test("line operations", () => {
  assert.deepEqual(sortLinesAscending(["item10", "item2", "Banana", "apple"]), ["apple", "Banana", "item2", "item10"]);
  assert.deepEqual(sortLinesDescending(["a", "c", "b"]), ["c", "b", "a"]);
  assert.deepEqual(removeDuplicateLines(["b", "a", "b", "a", "c"]), ["b", "a", "c"]);
  assert.deepEqual(removeEmptyLines(["a", "", "  ", "b"]), ["a", "b"]);
  assert.deepEqual(trimTrailingWhitespace(["a  ", "b\t"]), ["a", "b"]);
  assert.deepEqual(joinLinesWithCommas([" 1", "2 ", "", "3"]), ["1, 2, 3"]);
});

test("hashes match well-known digests", () => {
  assert.equal(md5(""), "d41d8cd98f00b204e9800998ecf8427e");
  assert.equal(md5("The quick brown fox jumps over the lazy dog"), "9e107d9d372bb6826bd81d3542a419d6");
  assert.equal(sha256(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assert.equal(sha256("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(sha256("a".repeat(1000)), "41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3");
  assert.equal(md5("中文"), "a7bac2239fcdcb3a067903d8077c4a07");
});

test("generated UUIDs are version 4", () => {
  const uuid = generateUUID({ getRandomValues: (bytes) => bytes.fill(0xff) });
  assert.equal(uuid, "ffffffff-ffff-4fff-bfff-ffffffffffff");
  assert.match(generateUUID(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

// MARK: - Editor integration

function makeEditor(text, selections, { readOnly = false } = {}) {
  let value = text;
  const messages = [];
  let cursorState = null;
  const decorations = new Map();
  let nextDecorationID = 0;
  const lineStarts = () => {
    // Large-file cases must not spend quadratic time copying the mock's index.
    const starts = [0];
    for (const line of value.split("\n")) {
      starts.push(starts.at(-1) + line.length + 1);
    }
    return starts;
  };
  const offsetOf = (line, column) => lineStarts()[line - 1] + column - 1;
  const positionAt = (offset) => {
    const starts = lineStarts();
    let line = 1;
    while (line < starts.length - 1 && starts[line] <= offset) line += 1;
    return [line, offset - starts[line - 1] + 1];
  };
  const toRange = (startOffset, endOffset) => {
    const [startLineNumber, startColumn] = positionAt(startOffset);
    const [endLineNumber, endColumn] = positionAt(endOffset);
    return { startLineNumber, startColumn, endLineNumber, endColumn };
  };
  const model = {
    getLineCount: () => value.split("\n").length,
    getLineContent: (line) => value.split("\n")[line - 1],
    getLineMaxColumn: (line) => value.split("\n")[line - 1].length + 1,
    getEOL: () => "\n",
    getValueInRange: (r) => value.slice(offsetOf(r.startLineNumber, r.startColumn), offsetOf(r.endLineNumber, r.endColumn)),
    deltaDecorations: (oldIDs, added) => {
      oldIDs.forEach((id) => decorations.delete(id));
      return added.map(({ range: r }) => {
        const id = `d${nextDecorationID += 1}`;
        decorations.set(id, offsetOf(r.startLineNumber, r.startColumn));
        return id;
      });
    },
    getDecorationRange: (id) => (decorations.has(id) ? toRange(decorations.get(id), decorations.get(id)) : null),
  };
  const editor = {
    getModel: () => model,
    getRawOptions: () => ({ readOnly }),
    getSelections: () => selections,
    pushUndoStop: () => {},
    executeEdits: (source, batch, computeCursorState) => {
      const ordered = batch.map((edit, index) => ({
        index,
        start: offsetOf(edit.range.startLineNumber, edit.range.startColumn),
        end: offsetOf(edit.range.endLineNumber, edit.range.endColumn),
        text: edit.text,
      })).sort((a, b) => a.start - b.start);
      let next = "";
      let cursor = 0;
      let delta = 0;
      const newOffsets = [];
      for (const edit of ordered) {
        next += value.slice(cursor, edit.start) + edit.text;
        cursor = edit.end;
        newOffsets[edit.index] = [edit.start + delta, edit.start + delta + edit.text.length];
        // Decorations after an edit move with it.
        for (const [id, offset] of decorations) {
          if (offset >= edit.end) decorations.set(id, offset + edit.text.length - (edit.end - edit.start));
        }
        delta += edit.text.length - (edit.end - edit.start);
      }
      value = next + value.slice(cursor);
      cursorState = computeCursorState(newOffsets.map(([start, end]) => ({ range: toRange(start, end) })));
      return true;
    },
  };
  return { editor, messages, text: () => value, cursorState: () => cursorState,
    decorationCount: () => decorations.size, postToNative: (type, payload) => messages.push({ type, payload }) };
}

const selectionFrom = (anchorLine, anchorColumn, line, column) => ({
  selectionStartLineNumber: anchorLine, selectionStartColumn: anchorColumn, positionLineNumber: line, positionColumn: column,
  startLineNumber: Math.min(anchorLine, line),
  startColumn: anchorLine < line || (anchorLine === line && anchorColumn <= column) ? anchorColumn : column,
  endLineNumber: Math.max(anchorLine, line),
  endColumn: anchorLine < line || (anchorLine === line && anchorColumn <= column) ? column : anchorColumn,
});

function selectionOver(anchorLine, anchorColumn, line, column) {
  return { selectionStartLineNumber: anchorLine, selectionStartColumn: anchorColumn, positionLineNumber: line, positionColumn: column };
}

const range = (startLineNumber, startColumn, endLineNumber, endColumn) => selectionFrom(startLineNumber, startColumn, endLineNumber, endColumn);

test("every native transform identifier has an implementation", () => {
  assert.equal(Object.keys(TEXT_TRANSFORMS).length, 28);
});

test("converts each selection separately", () => {
  const harness = makeEditor("user_name = order_id", [range(1, 1, 1, 10), range(1, 13, 1, 21)]);
  assert.equal(applyTextTransform(harness.editor, "camelCase", harness), "applied");
  assert.equal(harness.text(), "userName = orderId");
});

test("a failed decode reports the transform and leaves the text unchanged", () => {
  const harness = makeEditor("aGk= and !!", [range(1, 1, 1, 5), range(1, 10, 1, 12)]);
  assert.equal(applyTextTransform(harness.editor, "base64Decode", harness), "failed");
  assert.equal(harness.text(), "aGk= and !!");
  assert.deepEqual(harness.messages, [{ type: "textTransformFailed", payload: { transform: "base64Decode", reason: "invalidInput" } }]);
});

test("line operations use whole selected lines, or the whole document without a selection", () => {
  const selected = makeEditor("c\nb\na\nz", [range(1, 2, 3, 1)]);
  applyTextTransform(selected.editor, "sortAscending", selected);
  assert.equal(selected.text(), "b\nc\na\nz");

  const whole = makeEditor("c\nb\nc\n", [range(1, 1, 1, 1)]);
  applyTextTransform(whole.editor, "removeDuplicates", whole);
  assert.equal(whole.text(), "c\nb\n", "keeps the final newline at the end");
});

test("hashes are copied, not written into the document", () => {
  const harness = makeEditor("abc", [range(1, 1, 1, 4)]);
  assert.equal(applyTextTransform(harness.editor, "copySHA256", harness), "copied");
  assert.equal(harness.text(), "abc");
  assert.deepEqual(harness.messages, [{
    type: "writeClipboard",
    payload: { text: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", showCopiedToast: true },
  }]);
});

test("a UUID is inserted at every cursor", () => {
  const harness = makeEditor("id: \nid: ", [range(1, 5, 1, 5), range(2, 5, 2, 5)]);
  applyTextTransform(harness.editor, "insertUUID", harness);
  assert.match(harness.text(), /^id: [0-9a-f-]{36}\nid: [0-9a-f-]{36}$/);
});

test("removing selected blank lines removes the lines themselves", () => {
  const middle = makeEditor("a\n\n\nb", [range(2, 1, 3, 1)]);
  applyTextTransform(middle.editor, "removeEmptyLines", middle);
  assert.equal(middle.text(), "a\n\nb", "the selection ends at the start of line 3, so only line 2 goes");

  const last = makeEditor("a\n  ", [range(2, 1, 2, 3)]);
  applyTextTransform(last.editor, "removeEmptyLines", last);
  assert.equal(last.text(), "a");

  const whole = makeEditor("\n \n", [range(1, 1, 1, 1)]);
  applyTextTransform(whole.editor, "removeEmptyLines", whole);
  assert.equal(whole.text(), "");
});

test("every selection survives, in its own direction, and plain cursors stay put", () => {
  const harness = makeEditor("ab CD ef", [selectionFrom(1, 3, 1, 1), range(1, 4, 1, 6), range(1, 8, 1, 8)]);
  applyTextTransform(harness.editor, "upperCase", harness);
  assert.equal(harness.text(), "AB CD ef");
  assert.deepEqual(harness.cursorState(), [
    selectionOver(1, 3, 1, 1),
    selectionOver(1, 4, 1, 6),
    selectionOver(1, 8, 1, 8),
  ]);
  assert.equal(harness.decorationCount(), 0, "tracking decorations are removed");
});

test("a cursor after a growing conversion moves with the text", () => {
  const harness = makeEditor("hi x", [range(1, 1, 1, 3), range(1, 4, 1, 4)]);
  applyTextTransform(harness.editor, "base64Encode", harness);
  assert.equal(harness.text(), "aGk= x");
  assert.deepEqual(harness.cursorState()[1], selectionOver(1, 6, 1, 6));
});

test("dates whose parts roll over are rejected", () => {
  assert.equal(convertTimestamp("2024-02-29T08:00:00+08:00"), String(Date.UTC(2024, 1, 29) / 1000));
  for (const value of ["2024-10-31 25:00:00", "2024-10-31 10:61:00", "2024-10-31 10:40:60", "2024-04-31", "0099-01-01",
    "2024-02-30T00:00:00Z", "2023-02-29T00:00:00Z", "2024-10-31T24:00:00Z", "2024-10-31T10:00:00+25:00"]) {
    assert.throws(() => convertTimestamp(value), TextTransformError, value);
  }
});

test("a read-only document is never edited, but its hash can still be copied", () => {
  const harness = makeEditor("abc", [range(1, 1, 1, 4)], { readOnly: true });
  assert.equal(applyTextTransform(harness.editor, "upperCase", harness), "failed");
  assert.equal(applyTextTransform(harness.editor, "insertUUID", harness), "failed");
  assert.equal(harness.text(), "abc");
  assert.equal(applyTextTransform(harness.editor, "copyMD5", harness), "copied");
  assert.deepEqual(harness.messages.slice(0, 2).map((message) => message.payload),
    [{ transform: "upperCase", reason: "readOnly" }, { transform: "insertUUID", reason: "readOnly" }]);
});

test("input over the size limits is refused before any work is done", () => {
  const long = "a".repeat(TEXT_TRANSFORM_MAX_CHARACTERS + 1);
  const selected = makeEditor(long, [range(1, 1, 1, long.length + 1)]);
  assert.equal(applyTextTransform(selected.editor, "upperCase", selected), "failed");
  assert.equal(applyTextTransform(selected.editor, "copySHA256", selected), "failed");
  assert.equal(selected.text(), long);

  const manyLines = Array.from({ length: TEXT_TRANSFORM_MAX_LINES + 1 }, (_, index) => String(index)).join("\n");
  const whole = makeEditor(manyLines, [range(1, 1, 1, 1)]);
  assert.equal(applyTextTransform(whole.editor, "sortDescending", whole), "failed");
  assert.deepEqual(whole.messages.at(-1).payload, { transform: "sortDescending", reason: "tooLarge" });

  // A small selection inside a huge document is fine.
  const part = makeEditor(manyLines, [range(1, 1, 3, 2)]);
  assert.equal(applyTextTransform(part.editor, "sortDescending", part), "applied");
  assert.ok(part.text().startsWith("2\n1\n0\n3"));
});

test("a conversion that changes nothing says so", () => {
  const harness = makeEditor("你好 already_snake", [range(1, 1, 1, 17)]);
  assert.equal(applyTextTransform(harness.editor, "snakeCase", harness), "unchanged");
  assert.equal(harness.text(), "你好 already_snake");
  assert.deepEqual(harness.messages, [{ type: "textTransformUnchanged", payload: { transform: "snakeCase" } }]);
});
