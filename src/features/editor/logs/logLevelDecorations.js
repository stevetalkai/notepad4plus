// 普通和分块打开的日志共用这套着色，每个分屏只处理自己可见的行及其附近。

/** 每行只看开头这么多个字符，超长行不会对整行跑正则。 */
export const LOG_LEVEL_SCAN_CHARS = 120;
/** 可见范围上下各多取的行数。 */
export const LOG_LEVEL_BUFFER_LINES = 40;
/** 单次最多装饰的行数（防止异常高窗口或缩放时一次建过多装饰）。 */
export const LOG_LEVEL_MAX_LINES = 600;

const LEVEL_BY_WORD = {
  error: "error", fatal: "error", critical: "error", severe: "error",
  warn: "warn", warning: "warn",
  info: "info", notice: "info",
  debug: "debug", trace: "debug", verbose: "debug",
};
const WORDS = "ERROR|FATAL|CRITICAL|SEVERE|WARNING|WARN|NOTICE|INFO|DEBUG|TRACE|VERBOSE";

// [ERROR] / [warn] / [WARN ]（对齐用的空格）：方括号包裹，大小写不敏感。
const BRACKETED = new RegExp(`\\[\\s*(${WORDS})\\s*\\]`, "i");
// 裸词（ERROR: / " WARN " / "- INFO -"）：必须全大写，前后是分隔符，避免 URL、标识符、正文里的单词误判。
const BARE = new RegExp(`(^|[\\s(<|",])(${WORDS})(?=$|[\\s\\])>:|,"-])`);
// level=error / "level":"warn" / severity: ERROR：键名之后的值大小写不敏感。
const STRUCTURED = /\b(?:level|lvl|severity|loglevel)["']?\s*[=:]\s*["']?([A-Za-z]+)/i;
// .txt 也可能是说明文档。独立的大写词应出现在行首、时间戳之后或由竖线分隔的日志字段里。
const TEXT_LOG_PREFIX = /^\s*$|\|\s*$|\d{1,2}:\d{2}|\d{4}-\d{2}-\d{2}/;

/**
 * 识别一行日志的级别。返回 { level, start, end }（start/end 为 0 起的字符偏移，半开区间），识别不到返回 null。
 * level 取值：error / warn / info / debug。
 */
export function detectLogLevel(line, fileKind = "log") {
  if (typeof line !== "string" || line.length === 0) {
    return null;
  }
  const head = line.length > LOG_LEVEL_SCAN_CHARS ? line.slice(0, LOG_LEVEL_SCAN_CHARS) : line;
  let best = null;
  const consider = (match, wordIndex, word) => {
    const level = LEVEL_BY_WORD[word.toLowerCase()];
    if (typeof level !== "string") {
      return;
    }
    const start = match.index + wordIndex;
    if (!best || start < best.start) {
      best = { level, start, end: start + word.length };
    }
  };

  let match = BRACKETED.exec(head);
  if (match) {
    consider(match, match[0].indexOf(match[1]), match[1]);
  }
  match = BARE.exec(head);
  if (match && (fileKind === "log" || TEXT_LOG_PREFIX.test(head.slice(0, match.index + match[1].length)))) {
    consider(match, match[1].length, match[2]);
  }
  match = STRUCTURED.exec(head);
  if (match) {
    consider(match, match[0].length - match[1].length, match[1]);
  }
  return best;
}

export function logFileKind(fileName) {
  if (typeof fileName !== "string") return null;
  return /\.(log|txt)$/i.exec(fileName)?.[1].toLowerCase() ?? null;
}

/**
 * 由可见范围算出要装饰的行区间（含缓冲，夹在 1..lineCount，且不超过 maxLines）。无可见范围返回 null。
 * 范围过大时以可见区域起点为准截断。
 */
export function computeDecorationLineRange(visibleRanges, lineCount, buffer = LOG_LEVEL_BUFFER_LINES, maxLines = LOG_LEVEL_MAX_LINES) {
  if (!Array.isArray(visibleRanges) || visibleRanges.length === 0 || !(lineCount >= 1)) {
    return null;
  }
  let first = Infinity;
  let last = -Infinity;
  for (const range of visibleRanges) {
    first = Math.min(first, range.startLineNumber);
    last = Math.max(last, range.endLineNumber);
  }
  if (!Number.isFinite(first) || !Number.isFinite(last)) {
    return null;
  }
  const start = Math.max(1, first - buffer);
  let end = Math.min(lineCount, last + buffer);
  if (end - start + 1 > maxLines) {
    end = start + maxLines - 1;
  }
  return end >= start ? { start, end } : null;
}

/** 一行的装饰：级别关键字上色；错误、警告再加整行淡色条。 */
export function buildLineDecorations(lineNumber, detected) {
  const decorations = [{
    range: { startLineNumber: lineNumber, startColumn: detected.start + 1, endLineNumber: lineNumber, endColumn: detected.end + 1 },
    options: { inlineClassName: `log-level-keyword log-level-keyword-${detected.level}` },
  }];
  if (detected.level === "error" || detected.level === "warn") {
    decorations.push({
      range: { startLineNumber: lineNumber, startColumn: 1, endLineNumber: lineNumber, endColumn: 1 },
      options: { isWholeLine: true, className: `log-level-line log-level-line-${detected.level}` },
    });
  }
  return decorations;
}

/** 为区间内每一行读开头一小段并识别级别；只读每行前 LOG_LEVEL_SCAN_CHARS 个字符。 */
export function collectLogLevelDecorations(model, range, fileKind = "log") {
  const result = [];
  for (let line = range.start; line <= range.end; line += 1) {
    const length = model.getLineLength(line);
    if (length === 0) {
      continue;
    }
    const text = model.getValueInRange({
      startLineNumber: line, startColumn: 1,
      endLineNumber: line, endColumn: Math.min(length, LOG_LEVEL_SCAN_CHARS) + 1,
    });
    const detected = detectLogLevel(text, fileKind);
    if (detected) {
      result.push(...buildLineDecorations(line, detected));
    }
  }
  return result;
}

/**
 * getFileName(model) 返回当前模型对应的文件名。文件改名但模型未更换时由调用方通知 refreshFileName。
 */
export function attachLogLevelDecorations({
  editor,
  getFileName,
  onDetected,
  requestFrame = (callback) => window.requestAnimationFrame(callback),
  cancelFrame = (handle) => window.cancelAnimationFrame(handle),
}) {
  const collection = editor.createDecorationsCollection();
  let frameHandle = null;
  let disposed = false;
  let lastKey = "";
  let fileKind = null;

  const clear = () => {
    lastKey = "";
    collection.clear();
  };

  const update = () => {
    frameHandle = null;
    if (disposed) {
      return;
    }
    const model = editor.getModel();
    if (!fileKind || !model || model.isDisposed()) {
      return;
    }
    const range = computeDecorationLineRange(editor.getVisibleRanges(), model.getLineCount());
    if (!range) {
      clear();
      return;
    }
    // 同一模型版本、同一区间不重复建装饰（光标移动等不会触发，这里兜底布局事件）。
    const key = `${fileKind}:${model.id}:${model.getVersionId()}:${range.start}-${range.end}`;
    if (key === lastKey) {
      return;
    }
    lastKey = key;
    const decorations = collectLogLevelDecorations(model, range, fileKind);
    collection.set(decorations);
    if (fileKind === "txt" && decorations.length) onDetected?.(decorations[0].range.startLineNumber);
  };

  const schedule = () => {
    if (fileKind && !disposed && frameHandle === null) {
      frameHandle = requestFrame(update);
    }
  };

  const refreshFileName = () => {
    const model = editor.getModel();
    fileKind = model && !model.isDisposed() ? logFileKind(getFileName(model)) : null;
    if (fileKind) schedule();
    else if (lastKey) clear();
  };

  const subscriptions = [
    editor.onDidScrollChange((event) => {
      if (event.scrollTopChanged) {
        schedule();
      }
    }),
    editor.onDidChangeModel(() => {
      clear();
      refreshFileName();
    }),
    editor.onDidChangeModelContent(schedule),
    editor.onDidLayoutChange(schedule),
  ];
  refreshFileName();

  return {
    refreshFileName,
    dispose() {
      disposed = true;
      if (frameHandle !== null) {
        cancelFrame(frameHandle);
        frameHandle = null;
      }
      subscriptions.forEach((subscription) => subscription.dispose());
      collection.clear();
    },
  };
}
