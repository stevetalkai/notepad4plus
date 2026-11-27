// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/htmlPreviewLocator.js.
import { buildHtmlPreviewSrcDoc } from "./htmlPreviewDocument.js";
import { scanHTMLTags } from "./diagnostics.js";

export const HTML_LOCATOR_CHANNEL = "notepad-html-locator";
export const HTML_PREVIEW_ERROR_CHANNEL = "notepad-html-preview-errors";

const VOID_ELEMENTS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
  "meta", "param", "source", "track", "wbr",
]);

export function buildHTMLLocatorPreview(source, baseURL = "") {
  return buildHTMLEnhancedPreview(source, baseURL, { locator: true });
}

export function buildHTMLEnhancedPreview(source, baseURL = "", options = {}) {
  const text = String(source || "");
  const needsSourcePositions = options.locator === true || options.errorMonitor === true;
  const previewSource = needsSourcePositions ? annotateHTMLElements(text) : text;
  const document = buildHtmlPreviewSrcDoc(previewSource, baseURL);
  const bridges = [];
  if (options.locator === true) bridges.push(LOCATOR_BRIDGE);
  if (options.errorMonitor === true) bridges.push(ERROR_MONITOR_BRIDGE);
  return injectPreviewBridges(document, bridges.join(""));
}

export function annotateHTMLElements(source) {
  const text = String(source || "");
  const tokens = scanHTMLTags(text);
  const ranges = elementRanges(tokens, text.length)
    .sort((left, right) => left.token.nameEnd - right.token.nameEnd);
  const parts = [];
  let cursor = 0;
  for (const { token, rangeEnd } of ranges) {
    parts.push(
      text.slice(cursor, token.nameEnd),
      ` data-notepad-source-start="${token.start}" data-notepad-source-tag-end="${token.end}" data-notepad-source-end="${rangeEnd}"`
    );
    cursor = token.nameEnd;
  }
  parts.push(text.slice(cursor));
  return parts.join("");
}

function elementRanges(tokens, sourceLength) {
  const ranges = [];
  const stack = [];

  for (const token of tokens) {
    if (token.isClosing) {
      const matchingIndex = findMatchingStackIndex(stack, token.name);
      if (matchingIndex < 0) continue;
      for (let index = stack.length - 1; index >= matchingIndex; index -= 1) {
        const entry = stack.pop();
        entry.rangeEnd = index === matchingIndex ? token.end : token.start;
      }
      continue;
    }

    const entry = { token, rangeEnd: token.end };
    ranges.push(entry);
    if (!token.isSelfClosing && !VOID_ELEMENTS.has(token.name)) stack.push(entry);
  }

  stack.forEach(entry => {
    entry.rangeEnd = sourceLength;
  });
  return ranges;
}

function findMatchingStackIndex(stack, tagName) {
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    if (stack[index].token.name === tagName) return index;
  }
  return -1;
}

function injectPreviewBridges(document, bridges) {
  if (!bridges) return document;
  const head = /<head\b[^>]*>/iu.exec(document);
  if (!head) return `${bridges}${document}`;
  const insertionOffset = head.index + head[0].length;
  return `${document.slice(0, insertionOffset)}${bridges}${document.slice(insertionOffset)}`;
}

const LOCATOR_BRIDGE = `<style data-notepad-locator-style>
[data-notepad-locator-highlighted="true"] {
  outline: 2px solid #3b82f6 !important;
  outline-offset: 2px !important;
  box-shadow: 0 0 0 5px rgba(59, 130, 246, 0.2) !important;
}
</style><script data-notepad-locator-bridge>
(() => {
  const channel = "${HTML_LOCATOR_CHANNEL}";
  const selector = "[data-notepad-source-start]";
  let highlighted = null;
  let positionFrame = null;
  const resizeObserver = typeof ResizeObserver === "function"
    ? new ResizeObserver(() => schedulePosition())
    : null;

  const numberAttribute = (element, name) => Number(element.getAttribute(name));
  const locatorElementForTarget = target => {
    if (!(target instanceof Element)) return null;
    return target.closest(selector);
  };
  const clearHighlight = () => {
    resizeObserver?.disconnect();
    highlighted?.removeAttribute("data-notepad-locator-highlighted");
    highlighted = null;
    schedulePosition();
  };
  const sendPosition = () => {
    const bounds = highlighted?.getBoundingClientRect?.();
    parent.postMessage({
      channel,
      type: "position",
      rect: bounds ? {
        left: bounds.left,
        top: bounds.top,
        right: bounds.right,
        bottom: bounds.bottom,
        width: bounds.width,
        height: bounds.height,
        viewportWidth: innerWidth,
        viewportHeight: innerHeight,
      } : null,
    }, "*");
  };
  function schedulePosition() {
    if (positionFrame !== null) return;
    positionFrame = requestAnimationFrame(() => {
      positionFrame = null;
      sendPosition();
    });
  };
  const highlightOffset = offset => {
    const value = Number(offset);
    if (!Number.isFinite(value)) {
      clearHighlight();
      return;
    }
    const candidates = Array.from(document.querySelectorAll(selector)).filter(element => {
      const start = numberAttribute(element, "data-notepad-source-start");
      const end = numberAttribute(element, "data-notepad-source-end");
      return Number.isFinite(start) && Number.isFinite(end) && start <= value && value < end;
    });
    const next = candidates.sort((left, right) => {
      const leftRange = numberAttribute(left, "data-notepad-source-end") - numberAttribute(left, "data-notepad-source-start");
      const rightRange = numberAttribute(right, "data-notepad-source-end") - numberAttribute(right, "data-notepad-source-start");
      return leftRange - rightRange;
    })[0] || null;
    if (next === highlighted) {
      schedulePosition();
      return;
    }
    clearHighlight();
    highlighted = next;
    highlighted?.setAttribute("data-notepad-locator-highlighted", "true");
    if (highlighted) {
      resizeObserver?.observe(highlighted);
      resizeObserver?.observe(document.documentElement);
      const rect = highlighted.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth) {
        highlighted.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
      }
    }
    schedulePosition();
  };

  addEventListener("click", event => {
    const element = locatorElementForTarget(event.target);
    if (!element) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    parent.postMessage({
      channel,
      type: "select",
      startOffset: numberAttribute(element, "data-notepad-source-start"),
      endOffset: numberAttribute(element, "data-notepad-source-tag-end"),
    }, "*");
  }, true);

  addEventListener("message", event => {
    if (event.source !== parent || event.data?.channel !== channel) return;
    if (event.data.type === "highlight") highlightOffset(event.data.offset);
  });

  addEventListener("scroll", schedulePosition, true);
  addEventListener("resize", schedulePosition);
  addEventListener("load", schedulePosition);

  const sendReady = () => parent.postMessage({ channel, type: "ready" }, "*");
  sendReady();
  addEventListener("DOMContentLoaded", sendReady, { once: true });
})();
</script>`;

const ERROR_MONITOR_BRIDGE = `<script data-notepad-error-monitor-bridge>
(() => {
  const channel = "${HTML_PREVIEW_ERROR_CHANNEL}";
  const numberAttribute = (element, name) => {
    const value = element?.getAttribute?.(name);
    if (value === null || value === undefined || value === "") return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  };
  const describe = value => {
    if (value instanceof Error) return value.message || value.name;
    if (typeof value === "string") return value;
    try {
      const serialized = JSON.stringify(value);
      return serialized || String(value);
    } catch (_) {
      return String(value);
    }
  };
  const send = issue => parent.postMessage({ channel, type: "issue", issue }, "*");

  addEventListener("error", event => {
    const target = event.target;
    if (target && target !== window) {
      const tag = String(target.tagName || "resource").toLowerCase();
      const resourceURL = target.currentSrc || target.src || target.href || target.data || "";
      send({
        kind: "resource",
        message: tag + " resource failed to load",
        resourceURL: String(resourceURL || ""),
        startOffset: numberAttribute(target, "data-notepad-source-start"),
        endOffset: numberAttribute(target, "data-notepad-source-tag-end"),
      });
      return;
    }
    send({
      kind: "runtime",
      message: event.message || describe(event.error) || "JavaScript error",
      sourceURL: String(event.filename || ""),
      line: Number(event.lineno) || null,
      column: Number(event.colno) || null,
    });
  }, true);

  addEventListener("unhandledrejection", event => {
    send({
      kind: "promise",
      message: describe(event.reason) || "Unhandled Promise rejection",
    });
  });

  parent.postMessage({ channel, type: "ready" }, "*");
})();
</script>`;
