import test from "node:test";
import assert from "node:assert/strict";
import {
  LOG_LEVEL_SCAN_CHARS,
  attachLogLevelDecorations,
  buildLineDecorations,
  collectLogLevelDecorations,
  computeDecorationLineRange,
  detectLogLevel,
  logFileKind,
} from "./logLevelDecorations.js";

const level = (line) => detectLogLevel(line)?.level ?? null;

test("方括号形态：大小写不敏感", () => {
  assert.equal(level("2024-01-01 12:00:00 [ERROR] boom"), "error");
  assert.equal(level("[warn] disk almost full"), "warn");
  assert.equal(level("[Info] started"), "info");
  assert.equal(level("[TRACE] enter"), "debug");
  assert.equal(level("[FATAL] x"), "error");
  assert.equal(level("[WARN ] padded"), "warn");
  assert.deepEqual(detectLogLevel("a [ WARN ] b"), { level: "warn", start: 4, end: 8 });
});

test("裸词形态：全大写、前后是分隔符", () => {
  assert.equal(level("12:00 ERROR something failed"), "error");
  assert.equal(level("ERROR: failed"), "error");
  assert.equal(level("2024-01-01 - WARNING - slow"), "warn");
  assert.equal(level("INFO  Server started"), "info");
  assert.equal(level("x | DEBUG | y"), "debug");
  assert.equal(level("CRITICAL"), "error");
  assert.equal(level("SEVERE: oom"), "error");
  assert.equal(level("NOTICE: x"), "info");
  assert.equal(level("VERBOSE, y"), "debug");
});

test("键值形态：level= / \"level\": 之后大小写都算", () => {
  assert.equal(level("ts=1 level=error msg=x"), "error");
  assert.equal(level('{"level":"warn","msg":"x"}'), "warn");
  assert.equal(level('{"level": "INFO"}'), "info");
  assert.equal(level("severity: debug"), "debug");
  assert.equal(level("lvl=warning"), "warn");
});

test("关键字位置准确", () => {
  assert.deepEqual(detectLogLevel("ab [ERROR] c"), { level: "error", start: 4, end: 9 });
  assert.deepEqual(detectLogLevel("x ERROR y"), { level: "error", start: 2, end: 7 });
  assert.deepEqual(detectLogLevel("level=error"), { level: "error", start: 6, end: 11 });
});

test("不应误判：小写裸词、正文单词、URL、标识符", () => {
  assert.equal(level("this is an error message"), null);
  assert.equal(level("info about the product"), null);
  assert.equal(level("Error handling in the parser"), null);
  assert.equal(level("GET https://example.com/api/INFO/list"), null);
  assert.equal(level("see https://example.com/?q=ERROR"), null);
  assert.equal(level("ERROR_CODE=5"), null);
  assert.equal(level("STACKTRACE follows"), null);
  assert.equal(level("DEBUGGER attached"), null);
  assert.equal(level("level=unknown"), null);
  assert.equal(level("level=constructor"), null);
  assert.equal(level("[ERRORS]"), null);
});

test("空行与非字符串", () => {
  assert.equal(detectLogLevel(""), null);
  assert.equal(detectLogLevel(undefined), null);
  assert.equal(detectLogLevel(null), null);
});

test("只看行首一段：超出扫描范围的级别词忽略", () => {
  const far = `${"a ".repeat(LOG_LEVEL_SCAN_CHARS)}[ERROR]`;
  assert.equal(level(far), null);
  const near = `[ERROR] ${"x".repeat(5_000_000)}`;
  assert.equal(level(near), "error");
});

test("文件名判断", () => {
  assert.equal(logFileKind("app.log"), "log");
  assert.equal(logFileKind("NOTES.TXT"), "txt");
  assert.equal(logFileKind("app.log.1"), null);
  assert.equal(logFileKind("a.json"), null);
  assert.equal(logFileKind(""), null);
  assert.equal(logFileKind(undefined), null);
});

test("txt 中能识别日志格式，也能跳过正文里提到的大写单词", () => {
  for (const entry of ["INFO | ready", "2026-11-25T08:00:00Z INFO ready", "worker | INFO | ready", "[info] ready", "level=info ready"]) {
    assert.equal(detectLogLevel(entry, "txt")?.level, "info", entry);
  }
  assert.equal(detectLogLevel("The manual explains INFO and ERROR messages.", "txt"), null);
});

test("可见范围 → 装饰行区间", () => {
  const r = (a, b) => ({ startLineNumber: a, endLineNumber: b });
  assert.deepEqual(computeDecorationLineRange([r(100, 140)], 1000, 10), { start: 90, end: 150 });
  assert.deepEqual(computeDecorationLineRange([r(1, 30)], 1000, 10), { start: 1, end: 40 });
  assert.deepEqual(computeDecorationLineRange([r(990, 1000)], 1000, 10), { start: 980, end: 1000 });
  assert.deepEqual(computeDecorationLineRange([r(10, 20), r(50, 60)], 1000, 5), { start: 5, end: 65 });
  assert.equal(computeDecorationLineRange([], 1000), null);
  assert.equal(computeDecorationLineRange([r(1, 2)], 0), null);
  // 上限截断
  assert.deepEqual(computeDecorationLineRange([r(1, 5000)], 100000, 10, 600), { start: 1, end: 600 });
});

test("装饰：错误 / 警告带整行，信息 / 调试只有关键字", () => {
  const err = buildLineDecorations(7, { level: "error", start: 2, end: 7 });
  assert.equal(err.length, 2);
  assert.equal(err[0].range.startColumn, 3);
  assert.equal(err[0].range.endColumn, 8);
  assert.match(err[0].options.inlineClassName, /log-level-keyword-error/);
  assert.equal(err[1].options.isWholeLine, true);
  assert.equal(buildLineDecorations(1, { level: "warn", start: 0, end: 4 }).length, 2);
  assert.equal(buildLineDecorations(1, { level: "info", start: 0, end: 4 }).length, 1);
  assert.equal(buildLineDecorations(1, { level: "debug", start: 0, end: 5 }).length, 1);
});

function fakeModel(lines, id = "m1") {
  let version = 1;
  return {
    id,
    reads: [],
    isDisposed: () => false,
    getLineCount: () => lines.length,
    getLineLength: (n) => lines[n - 1].length,
    getVersionId: () => version,
    bump: () => { version += 1; },
    getValueInRange(range) {
      this.reads.push(range);
      return lines[range.startLineNumber - 1].slice(range.startColumn - 1, range.endColumn - 1);
    },
  };
}

test("只读取区间内每行的开头一段", () => {
  const model = fakeModel(["[ERROR] " + "x".repeat(10000), "plain", "", "WARN y"]);
  const decorations = collectLogLevelDecorations(model, { start: 1, end: 4 });
  assert.equal(decorations.length, 4); // error: 2，warn: 2
  assert.ok(model.reads.every((range) => range.endColumn <= LOG_LEVEL_SCAN_CHARS + 1));
  assert.equal(model.reads.length, 3); // 空行不读
});

function fakeEditor(model) {
  const listeners = {};
  const sub = (name) => (handler) => {
    listeners[name] = handler;
    return { dispose: () => { delete listeners[name]; } };
  };
  const state = { decorations: [], cleared: 0, sets: 0, visible: [{ startLineNumber: 1, endLineNumber: 3 }] };
  return {
    state,
    listeners,
    setModel(m) { model = m; },
    getModel: () => model,
    getVisibleRanges: () => state.visible,
    createDecorationsCollection: () => ({
      set: (list) => { state.decorations = list; state.sets += 1; },
      clear: () => { state.decorations = []; state.cleared += 1; },
    }),
    onDidScrollChange: sub("scroll"),
    onDidChangeModel: sub("model"),
    onDidChangeModelContent: sub("content"),
    onDidLayoutChange: sub("layout"),
  };
}

function setup(fileName = "app.log") {
  const lines = Array.from({ length: 2000 }, (_, i) => (i === 1 ? "[ERROR] boom" : i === 1500 ? "WARN late" : "plain"));
  const model = fakeModel(lines);
  const editor = fakeEditor(model);
  const frames = [];
  const controller = attachLogLevelDecorations({
    editor,
    getFileName: (currentModel) => currentModel === model ? fileName : "",
    requestFrame: (cb) => { frames.push(cb); return frames.length; },
    cancelFrame: () => { frames.length = 0; },
  });
  const flush = () => { const cbs = frames.splice(0); cbs.forEach((cb) => cb()); };
  const rename = name => { fileName = name; controller.refreshFileName(); };
  return { editor, model, controller, frames, flush, rename };
}

test("控制器：多次事件合并到一帧，只装饰可见区间", () => {
  const { editor, frames, flush } = setup();
  editor.listeners.scroll({ scrollTopChanged: true });
  editor.listeners.scroll({ scrollTopChanged: true });
  editor.listeners.content();
  assert.equal(frames.length, 1);
  flush();
  assert.equal(editor.state.sets, 1);
  assert.equal(editor.state.decorations.length, 2); // 第 2 行 ERROR；第 1501 行不在区间内
});

test("控制器：滚动后装饰跟着可见范围走；横向滚动不触发", () => {
  const { editor, frames, flush } = setup();
  flush();
  editor.state.visible = [{ startLineNumber: 1490, endLineNumber: 1520 }];
  editor.listeners.scroll({ scrollTopChanged: false });
  assert.equal(frames.length, 0);
  editor.listeners.scroll({ scrollTopChanged: true });
  flush();
  assert.equal(editor.state.decorations.length, 2); // WARN late
  assert.match(editor.state.decorations[0].options.inlineClassName, /warn/);
});

test("普通模型改名为日志立即上色，改回代码文件立即清除且滚动不再读取内容", () => {
  const { editor, frames, model, flush, rename } = setup("a.json");
  assert.equal(frames.length, 0);
  assert.equal(model.reads.length, 0);
  for (const name of ["a.log", "a.txt"]) {
    rename(name);
    flush();
    assert.match(editor.state.decorations[0].options.inlineClassName, /keyword-error/);
  }
  rename("a.js");
  const readCount = model.reads.length;
  editor.listeners.scroll({ scrollTopChanged: true });
  assert.equal(frames.length, 0);
  assert.equal(editor.state.decorations.length, 0);
  assert.equal(model.reads.length, readCount);
});

test("切换到非日志标签时丢弃上一标签待处理的滚动", () => {
  const { editor, frames, model, flush } = setup();
  assert.equal(frames.length, 1);
  const next = fakeModel(["INFO | also in code"], "code");
  editor.setModel(next);
  editor.listeners.model();
  flush();
  assert.equal(model.reads.length, 0);
  assert.equal(next.reads.length, 0);
  assert.equal(editor.state.decorations.length, 0);
});

test("控制器：dispose 清除装饰并解除监听", () => {
  const { editor, controller, frames } = setup();
  controller.dispose();
  assert.equal(Object.keys(editor.listeners).length, 0);
  assert.equal(editor.state.decorations.length, 0);
  assert.equal(frames.length, 0);
});

test("控制器：内容变化后重新装饰", () => {
  const { editor, model, flush } = setup();
  flush();
  const sets = editor.state.sets;
  flush();
  editor.listeners.layout();
  flush();
  assert.equal(editor.state.sets, sets); // 版本与区间都没变，不重复建
  model.bump();
  editor.listeners.content();
  flush();
  assert.equal(editor.state.sets, sets + 1);
});
