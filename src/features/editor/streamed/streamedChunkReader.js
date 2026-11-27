// 流式文档的分段读取：按 Range 顺序拉取字节、流式解码，再把文本整理成适中的块交给调用方。
// 纯逻辑，不依赖 monaco，可在 node 下单测。

export const MIN_TEXT_CHUNK_CHARS = 256 * 1024;
export const MAX_TEXT_CHUNK_CHARS = 2 * 1024 * 1024;

export function createAbortError() {
  const error = new Error("Streamed document load aborted");
  error.name = "AbortError";
  return error;
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

function isHighSurrogate(code) {
  return code >= 0xd800 && code <= 0xdbff;
}

// 把解码出的文本攒到 [minChars, maxChars] 区间再交出去；切分时不拆开代理对。
function createTextChunker(onText, minChars, maxChars) {
  let pending = [];
  let pendingLength = 0;

  const emit = (text) => {
    let start = 0;
    while (text.length - start > maxChars) {
      let end = start + maxChars;
      if (isHighSurrogate(text.charCodeAt(end - 1))) {
        end -= 1;
      }
      onText(text.slice(start, end));
      start = end;
    }
    return start === 0 ? text : text.slice(start);
  };

  const flushPending = () => {
    if (pendingLength === 0) {
      return;
    }
    const joined = pending.length === 1 ? pending[0] : pending.join("");
    pending = [];
    pendingLength = 0;
    const rest = emit(joined);
    if (rest.length > 0) {
      onText(rest);
    }
  };

  return {
    push(text) {
      if (!text) {
        return;
      }
      pending.push(text);
      pendingLength += text.length;
      if (pendingLength >= minChars) {
        flushPending();
      }
    },
    flush: flushPending,
  };
}

function createChunkDecoder(encodingLabel) {
  // 浏览器把 ISO-8859-1 当作 Windows-1252，Swift 则按字节原值写回 Latin-1。
  if (encodingLabel === "iso-8859-1") {
    return (bytes = new Uint8Array()) => {
      const pieces = [];
      // 限制单次调用的参数个数，大区间也能在 WebKit 中解码。
      const batchSize = 8192;
      for (let offset = 0; offset < bytes.length; offset += batchSize) {
        pieces.push(String.fromCharCode.apply(null, bytes.subarray(offset, offset + batchSize)));
      }
      return pieces.join("");
    };
  }
  // 默认吃掉 UTF 编码开头的 BOM，与 Swift 读取普通文件一致。
  const decoder = new TextDecoder(encodingLabel || "utf-8", { fatal: true });
  return (bytes, options) => {
    try {
      return decoder.decode(bytes, options);
    } catch (error) {
      if (error instanceof TypeError) throw new Error("invalidTextEncoding");
      throw error;
    }
  };
}

/**
 * 顺序分段读取整个文件并解码。
 *
 * @param {object} options
 * @param {(start: number, endInclusive: number) => Promise<{bytes: Uint8Array, total?: number}>} options.fetchRange
 * @param {number} options.totalBytes 文件字节数
 * @param {number} options.chunkBytes 每次请求的字节数
 * @param {string} options.encodingLabel WHATWG 编码标签
 * @param {(text: string) => void} options.onText 收到一块文本（约 256KB–2MB 字符）
 * @param {(loaded: number, total: number) => void} [options.onProgress]
 * @param {AbortSignal} [options.signal]
 * @returns {Promise<{bytesRead: number, characterCount: number}>}
 */
export async function readStreamedText({
  fetchRange,
  totalBytes,
  chunkBytes,
  encodingLabel,
  onText,
  onProgress = () => {},
  signal,
  minTextChunkChars = MIN_TEXT_CHUNK_CHARS,
  maxTextChunkChars = MAX_TEXT_CHUNK_CHARS,
}) {
  if (!Number.isFinite(totalBytes) || totalBytes < 0) {
    throw new Error(`Invalid file size: ${totalBytes}`);
  }
  if (!Number.isFinite(chunkBytes) || chunkBytes <= 0) {
    throw new Error(`Invalid chunk size: ${chunkBytes}`);
  }

  const decode = createChunkDecoder(encodingLabel);
  let characterCount = 0;
  const chunker = createTextChunker((text) => {
    characterCount += text.length;
    onText(text);
  }, minTextChunkChars, maxTextChunkChars);

  let total = totalBytes;
  let offset = 0;
  onProgress(0, total);

  while (offset < total) {
    throwIfAborted(signal);
    const endInclusive = Math.min(offset + chunkBytes, total) - 1;
    const result = await fetchRange(offset, endInclusive);
    throwIfAborted(signal);

    const bytes = result?.bytes;
    if (!bytes || bytes.length === 0) {
      // 服务器没有前进：继续请求只会死循环。
      throw new Error(`Range ${offset}-${endInclusive} returned no data`);
    }
    // 文件在加载期间被截短时，以服务器报告的总长为准，绝不超过最初的大小。
    if (Number.isFinite(result.total) && result.total >= 0 && result.total < total) {
      total = result.total;
    }

    // 服务器可能把区间截短，按实际返回的字节数推进。
    const usable = Math.min(bytes.length, total - offset);
    if (usable <= 0) {
      break;
    }
    const slice = usable === bytes.length ? bytes : bytes.subarray(0, usable);
    chunker.push(decode(slice, { stream: true }));
    offset += usable;
    onProgress(offset, total);
  }

  throwIfAborted(signal);
  chunker.push(decode());
  chunker.flush();
  return { bytesRead: offset, characterCount };
}
