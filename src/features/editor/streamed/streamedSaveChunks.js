// 保存时把模型快照切成适中的块。块边界绝不切开代理对：
// WebKit 把 JS 字符串交给 Swift 时，孤立的代理项会变成 U+FFFD，造成静默的数据损坏。
// 纯逻辑，不依赖 monaco，可在 node 下单测。

/** 每块的 UTF-16 码元数上限（约 2M，落在 1–4M 区间；遇代理对时少 1）。 */
export const SAVE_CHUNK_CODE_UNITS = 2 * 1024 * 1024;

function isHighSurrogate(code) {
  return code >= 0xd800 && code <= 0xdbff;
}

/**
 * 从快照（`model.createSnapshot(true)`，含 BOM 时开头是 U+FEFF）逐块产出文本。
 * 非最后一块的长度为 maxCodeUnits 或 maxCodeUnits - 1；空文档不产出任何块。
 *
 * @param {{read: () => (string|null)}} snapshot
 * @param {number} [maxCodeUnits]
 */
export function* readSnapshotChunks(snapshot, maxCodeUnits = SAVE_CHUNK_CODE_UNITS) {
  if (!Number.isInteger(maxCodeUnits) || maxCodeUnits < 2) {
    throw new Error(`Invalid save chunk size: ${maxCodeUnits}`);
  }
  let pending = [];
  let pendingLength = 0;

  const drain = function* (isFinal) {
    let text = pending.length === 1 ? pending[0] : pending.join("");
    pending = [];
    pendingLength = 0;
    let start = 0;
    while (text.length - start > maxCodeUnits || (isFinal && start < text.length)) {
      let end = Math.min(start + maxCodeUnits, text.length);
      // 末尾是高位代理且后面还有字符：留给下一块，保持代理对完整。
      if (end < text.length && isHighSurrogate(text.charCodeAt(end - 1))) {
        end -= 1;
      }
      yield text.slice(start, end);
      start = end;
    }
    if (start < text.length) {
      text = start === 0 ? text : text.slice(start);
      pending.push(text);
      pendingLength = text.length;
    }
  };

  let piece;
  while ((piece = snapshot.read()) !== null) {
    if (typeof piece !== "string" || piece.length === 0) {
      continue;
    }
    pending.push(piece);
    pendingLength += piece.length;
    if (pendingLength > maxCodeUnits) {
      yield* drain(false);
    }
  }
  if (pendingLength > 0) {
    yield* drain(true);
  }
}
