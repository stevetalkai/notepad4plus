// 流式文档的分片异步搜索核心。
//
// 同步的 model.findMatches 在 1GB 文件上会卡住主线程数秒，这里把搜索按行区间切成小片，片与片之间
// 让出主线程，可取消，有命中上限。只依赖模型的最小接口，不依赖真实 monaco，便于单测：
//   getLineCount() / getLineMaxColumn(line) / getLineContent(line) / getVersionId() / isDisposed()
//   findMatches(query, range, isRegex, matchCase, wordSeparators, captureMatches, limit)  —— 由匹配器调用
//
// 跨行匹配（正则含 \n、\r、\W，与 Monaco 的判定一致）：每片的搜索范围向后多取若干行（重叠），只收起点
// 落在本片内的命中；下一片从「上一条命中的终点」与「下一片首行」中较后者开始，并跳过与上一条完全相同的
// 命中。这样分片结果与整篇搜索一致（不漏不重），前提是单条命中跨越的行数不超过重叠行数（默认 1000 行）；
// 贪婪命中顶到重叠区末尾时把重叠扩大 4 倍重搜本片，直到上限 STREAMED_SEARCH_MAX_OVERLAP_LINES。
// 已知限制：跨越行数超过重叠、且尾部不在重叠区内的命中会漏掉（正则无法从片尾续跑，整篇物化又不可行）。

/** 全局命中上限：查找全部、计数、全部替换都以此为界。 */
export const STREAMED_SEARCH_MAX_MATCHES = 20000;
/** 片大小（行数）的起步值与上下界。 */
export const STREAMED_SEARCH_DEFAULT_SLICE_LINES = 50000;
export const STREAMED_SEARCH_MIN_SLICE_LINES = 500;
export const STREAMED_SEARCH_MAX_SLICE_LINES = 1000000;
/** 起步片按平均行长折算成约这么多字符：首片还不知道查询有多重（重正则约 30ns/字符），取小些，之后每片最多翻倍。 */
export const STREAMED_SEARCH_INITIAL_SLICE_CHARACTERS = 500000;
/** 单片主线程占用的目标值（毫秒）；每片之后按耗时调整下一片，单步最多放大 2 倍。 */
export const STREAMED_SEARCH_TARGET_SLICE_MS = 16;
/** 跨行匹配的重叠行数（起步 / 上限）。 */
export const STREAMED_SEARCH_OVERLAP_LINES = 1000;
export const STREAMED_SEARCH_MAX_OVERLAP_LINES = 65536;

/** 一次扫描的结束原因。 */
export const ScanStatus = Object.freeze({
  complete: "complete", // 扫完了指定范围
  limit: "limit", // 达到 limit 提前停止
  cancelled: "cancelled",
  modelChanged: "modelChanged", // 扫描期间模型被编辑（versionId 变化）
  disposed: "disposed",
});

const MONACO_UNLIMITED = 1073741824;

/** 与 Monaco 判定一致：字面量含换行，或正则源码含 \n / \r / \W 时按多行搜索。 */
export function isMultilineQuery(query, isRegex) {
  const source = String(query ?? "");
  if (!isRegex) {
    return source.includes("\n");
  }
  for (let index = 0; index < source.length; index += 1) {
    const code = source.charCodeAt(index);
    if (code === 10) {
      return true;
    }
    if (code === 92) {
      index += 1;
      const next = source[index];
      if (next === "n" || next === "r" || next === "W") {
        return true;
      }
    }
  }
  return false;
}

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/** 按上一片耗时算下一片的行数：向目标耗时靠拢，单步放大不超过 2 倍，缩小不超过 4 倍，并夹在上下界内。 */
export function nextSliceLines(current, elapsedMs, {
  targetMs = STREAMED_SEARCH_TARGET_SLICE_MS,
  minLines = STREAMED_SEARCH_MIN_SLICE_LINES,
  maxLines = STREAMED_SEARCH_MAX_SLICE_LINES,
} = {}) {
  const ratio = elapsedMs > 0 ? targetMs / elapsedMs : 2;
  const proposed = Math.round(current * clamp(ratio, 0.25, 2));
  return clamp(proposed, minLines, maxLines);
}

/** 起步片：建议值 5 万行，但按平均行长折算后不超过约 50 万字符。 */
export function initialSliceLines(model, {
  defaultLines = STREAMED_SEARCH_DEFAULT_SLICE_LINES,
  minLines = STREAMED_SEARCH_MIN_SLICE_LINES,
  maxLines = STREAMED_SEARCH_MAX_SLICE_LINES,
} = {}) {
  const lineCount = Math.max(1, model.getLineCount());
  const length = typeof model.getValueLength === "function" ? model.getValueLength() : 0;
  const average = length > 0 ? length / lineCount : 0;
  const byCharacters = average > 0 ? Math.floor(STREAMED_SEARCH_INITIAL_SLICE_CHARACTERS / average) : defaultLines;
  return clamp(Math.min(defaultLines, byCharacters), minLines, maxLines);
}

/** 让出主线程：优先 MessageChannel（不受 setTimeout 嵌套 4ms 钳制），否则 setTimeout(0)。macOS 12 没有 scheduler.yield。 */
export function createYieldToHost() {
  if (typeof MessageChannel !== "function") {
    return () => new Promise((resolve) => setTimeout(resolve, 0));
  }
  let channel = null;
  const pending = [];
  return () => new Promise((resolve) => {
    if (!channel) {
      channel = new MessageChannel();
      channel.port1.onmessage = () => pending.shift()?.();
      // Node（单测）里端口会挂住进程；浏览器里没有 unref。
      channel.port1.unref?.();
      channel.port2.unref?.();
    }
    pending.push(resolve);
    channel.port2.postMessage(0);
  });
}

const defaultYieldToHost = createYieldToHost();
const defaultNow = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

export function comparePositions(left, right) {
  return left.lineNumber - right.lineNumber || left.column - right.column;
}

export const rangeStart = (range) => ({ lineNumber: range.startLineNumber, column: range.startColumn });
export const rangeEnd = (range) => ({ lineNumber: range.endLineNumber, column: range.endColumn });

export function rangesEqual(left, right) {
  return Boolean(left && right)
    && left.startLineNumber === right.startLineNumber
    && left.startColumn === right.startColumn
    && left.endLineNumber === right.endLineNumber
    && left.endColumn === right.endColumn;
}

const toPlainRange = (range) => ({
  startLineNumber: range.startLineNumber,
  startColumn: range.startColumn,
  endLineNumber: range.endLineNumber,
  endColumn: range.endColumn,
});

/** 标准匹配器：在给定范围内调用 model.findMatches，返回按位置排序的范围数组。 */
export function createFindMatchesMatcher({ query, isRegex = false, matchCase = false, wordSeparators = null }) {
  return {
    multiline: isMultilineQuery(query, isRegex),
    find(model, range, limit) {
      const monacoLimit = Number.isFinite(limit) ? Math.max(1, limit) : MONACO_UNLIMITED;
      return model.findMatches(query, range, isRegex, matchCase, wordSeparators, false, monacoLimit)
        .map((match) => toPlainRange(match.range));
    },
  };
}

/** 逐行匹配器（多关键词「行」模式）：matchLine(lineText, lineNumber, model) 返回该行的命中范围或 null。 */
export function createLineMatcher(matchLine) {
  return {
    multiline: false,
    find(model, range, limit) {
      const found = [];
      for (let line = range.startLineNumber; line <= range.endLineNumber && found.length < limit; line += 1) {
        const match = matchLine(model.getLineContent(line), line, model);
        if (match) {
          found.push(match);
        }
      }
      return found;
    },
  };
}

function createScanContext(model, options) {
  const bounds = {
    targetMs: options.targetSliceMs ?? STREAMED_SEARCH_TARGET_SLICE_MS,
    minLines: options.minSliceLines ?? STREAMED_SEARCH_MIN_SLICE_LINES,
    maxLines: options.maxSliceLines ?? STREAMED_SEARCH_MAX_SLICE_LINES,
  };
  const startingLines = options.sliceLines ?? initialSliceLines(model, bounds);
  return {
    model,
    bounds,
    versionId: model.getVersionId(),
    sliceLines: clamp(startingLines, bounds.minLines, bounds.maxLines),
    isCancelled: options.isCancelled || (() => false),
    yieldToHost: options.yieldToHost || defaultYieldToHost,
    now: options.now || defaultNow,
    onProgress: options.onProgress || (() => {}),
    stats: { slices: 0, maxSliceMs: 0, sliceMs: 0 },
  };
}

/** 片间检查点：先让出主线程，再看是否被取消 / 模型释放 / 模型被编辑。 */
async function checkpoint(context) {
  await context.yieldToHost();
  if (context.isCancelled()) return ScanStatus.cancelled;
  if (context.model.isDisposed()) return ScanStatus.disposed;
  if (context.model.getVersionId() !== context.versionId) return ScanStatus.modelChanged;
  return null;
}

function recordSlice(context, startedAt) {
  const elapsed = context.now() - startedAt;
  context.stats.slices += 1;
  context.stats.sliceMs += elapsed;
  context.stats.maxSliceMs = Math.max(context.stats.maxSliceMs, elapsed);
  context.sliceLines = nextSliceLines(context.sliceLines, elapsed, context.bounds);
}

/**
 * 从 `from` 向后扫描到 `toLine`（含），收集起点不早于 `from` 的命中，最多 `limit` 条。
 * `skipRange`：与之完全相同的命中不计（「查找下一个」跳过当前选中的那一条）。
 * `onMatch(range)`：每收下一条命中时同步回调。
 * 返回 { status, matches, stats }；status 为 limit 时表示还可能有更多命中。
 */
export async function scanForward(model, matcher, options = {}) {
  const context = createScanContext(model, options);
  const lineCount = model.getLineCount();
  const from = options.from || { lineNumber: 1, column: 1 };
  const toLine = Math.min(options.toLine ?? lineCount, lineCount);
  const limit = options.limit ?? Infinity;
  const skipRange = options.skipRange || null;
  const onMatch = options.onMatch || (() => {});
  const matches = [];
  const totalLines = Math.max(0, toLine - from.lineNumber + 1);
  const done = (status) => ({ status, matches, stats: context.stats });

  let last = null;
  // 收下一条命中；返回 true 表示已达上限。
  const accept = (range) => {
    if (comparePositions(rangeStart(range), from) < 0) return false;
    if (skipRange && rangesEqual(range, skipRange)) return false;
    if (last && rangesEqual(range, last)) return false;
    matches.push(range);
    last = range;
    onMatch(range);
    return matches.length >= limit;
  };

  if (totalLines === 0 || limit <= 0) {
    return done(ScanStatus.complete);
  }

  let position = { lineNumber: from.lineNumber, column: 1 };
  let first = true;

  // 单行查询从行中间开始时：Monaco 按子串搜行首片段会让 ^ 之类的锚点错位，所以整行搜索再按起点过滤。
  if (!matcher.multiline && from.column > 1) {
    const startedAt = context.now();
    const line = from.lineNumber;
    const found = matcher.find(model, {
      startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: model.getLineMaxColumn(line),
    }, Infinity);
    for (const range of found) {
      if (accept(range)) {
        recordSlice(context, startedAt);
        return done(ScanStatus.limit);
      }
    }
    recordSlice(context, startedAt);
    position = { lineNumber: line + 1, column: 1 };
    first = false;
  } else if (matcher.multiline) {
    position = { ...from };
  }

  let overlap = options.overlapLines ?? STREAMED_SEARCH_OVERLAP_LINES;
  const maxOverlap = options.maxOverlapLines ?? STREAMED_SEARCH_MAX_OVERLAP_LINES;

  while (position.lineNumber <= toLine) {
    if (!first) {
      const stop = await checkpoint(context);
      if (stop) return done(stop);
    }
    first = false;

    const startedAt = context.now();
    const endLine = Math.min(toLine, position.lineNumber + context.sliceLines - 1);
    let searchEndLine = endLine;
    let found;
    for (;;) {
      searchEndLine = matcher.multiline ? Math.min(lineCount, endLine + overlap) : endLine;
      const searchEndColumn = model.getLineMaxColumn(searchEndLine);
      found = matcher.find(model, {
        startLineNumber: position.lineNumber,
        startColumn: position.column,
        endLineNumber: searchEndLine,
        endColumn: searchEndColumn,
      }, limit - matches.length + 2);
      // 跨行命中顶到重叠区末尾：可能被截断，扩大重叠重搜本片。
      const touchesEnd = matcher.multiline && searchEndLine < lineCount && found.some((range) => (
        range.startLineNumber <= endLine
        && range.endLineNumber === searchEndLine
        && range.endColumn === searchEndColumn
      ));
      if (!touchesEnd || overlap >= maxOverlap) break;
      overlap = Math.min(maxOverlap, overlap * 4);
    }

    for (const range of found) {
      if (range.startLineNumber > endLine) break;
      if (accept(range)) {
        recordSlice(context, startedAt);
        return done(ScanStatus.limit);
      }
    }
    recordSlice(context, startedAt);

    position = { lineNumber: endLine + 1, column: 1 };
    if (last && comparePositions(rangeEnd(last), position) > 0) {
      position = rangeEnd(last);
    }
    context.onProgress(Math.min(totalLines, position.lineNumber - from.lineNumber), totalLines, matches.length);
  }
  return done(ScanStatus.complete);
}

/**
 * 从 `before`（不含）向前扫描到 `fromLine`，找起点早于 `before` 的最后一条命中，找到即停。
 * 返回 { status, match, stats }。跨行查询同样带重叠；向前扫描时片首的锚定与整篇搜索可能略有出入
 * （与 Monaco 自身的 findPreviousMatch 同样是近似）。
 */
export async function scanBackward(model, matcher, options = {}) {
  const context = createScanContext(model, options);
  const lineCount = model.getLineCount();
  const before = options.before || { lineNumber: lineCount + 1, column: 1 };
  const fromLine = Math.max(1, options.fromLine ?? 1);
  const overlap = options.overlapLines ?? STREAMED_SEARCH_OVERLAP_LINES;
  const firstLine = Math.min(before.lineNumber, lineCount);
  const totalLines = Math.max(0, firstLine - fromLine + 1);
  const done = (status, match = null) => ({ status, match, stats: context.stats });

  let endLine = firstLine;
  let first = true;
  while (endLine >= fromLine) {
    if (!first) {
      const stop = await checkpoint(context);
      if (stop) return done(stop);
    }
    first = false;

    const startedAt = context.now();
    const startLine = Math.max(fromLine, endLine - context.sliceLines + 1);
    const searchEndLine = matcher.multiline ? Math.min(lineCount, endLine + overlap) : endLine;
    const found = matcher.find(model, {
      startLineNumber: startLine,
      startColumn: 1,
      endLineNumber: searchEndLine,
      endColumn: model.getLineMaxColumn(searchEndLine),
    }, Infinity);
    let best = null;
    for (const range of found) {
      if (range.startLineNumber > endLine || comparePositions(rangeStart(range), before) >= 0) break;
      best = range;
    }
    recordSlice(context, startedAt);
    if (best) {
      return done(ScanStatus.complete, best);
    }
    endLine = startLine - 1;
    context.onProgress(firstLine - endLine, totalLines, 0);
  }
  return done(ScanStatus.complete);
}

/** 二分查找 `range` 在按位置排序的 `matches` 里的下标；找不到返回 -1。 */
export function indexOfRange(matches, range) {
  let low = 0;
  let high = matches.length - 1;
  const target = rangeStart(range);
  while (low <= high) {
    const middle = (low + high) >> 1;
    const order = comparePositions(rangeStart(matches[middle]), target);
    if (order < 0) {
      low = middle + 1;
    } else if (order > 0) {
      high = middle - 1;
    } else {
      // 起点相同的命中最多只有一条（零长度与非零长度不会同起点并存于一次扫描），仍逐个核对终点。
      for (let index = middle; index >= 0 && comparePositions(rangeStart(matches[index]), target) === 0; index -= 1) {
        if (rangesEqual(matches[index], range)) return index;
      }
      for (let index = middle + 1; index < matches.length && comparePositions(rangeStart(matches[index]), target) === 0; index += 1) {
        if (rangesEqual(matches[index], range)) return index;
      }
      return -1;
    }
  }
  return -1;
}
