// Source: fixed main de52d696.
export {
  buildConnectionPath,
  resolveConnectionGeometry,
} from "./connectionGeometry.js";

export function previewBlocks(containerOrBlocks) {
  const blocks = Array.isArray(containerOrBlocks)
    ? containerOrBlocks
    : Array.from(containerOrBlocks?.querySelectorAll?.("[data-source-line]") || []);

  return blocks.filter((element) => Number.isInteger(Number(element?.dataset?.sourceLine)));
}

export function findPreviewBlockForLine(containerOrBlocks, lineNumber) {
  if (!Number.isInteger(lineNumber)) {
    return null;
  }

  let containingBlock = null;
  let precedingBlock = null;
  for (const block of previewBlocks(containerOrBlocks)) {
    const start = Number(block.dataset.sourceLine);
    const end = Number(block.dataset.sourceEndLine || start);
    if (start <= lineNumber && end >= lineNumber) {
      if (!containingBlock || lineSpan(block) <= lineSpan(containingBlock)) {
        containingBlock = block;
      }
      continue;
    }
    if (start <= lineNumber && (!precedingBlock || start >= Number(precedingBlock.dataset.sourceLine))) {
      precedingBlock = block;
    }
  }

  return containingBlock || precedingBlock || previewBlocks(containerOrBlocks)[0] || null;
}

export function sourceLineFromPreviewTarget(target, preview) {
  const block = previewSourceBlockFromTarget(target, preview);
  const line = firstSelectableSourceLine(block);
  return Number.isInteger(line) && line > 0 ? line : null;
}

export function blockLineRatio(block, lineNumber) {
  const fencedCodeRatio = fencedCodeBlockRatio(block);
  if (Number.isFinite(fencedCodeRatio)) {
    return fencedCodeRatio;
  }

  const start = Number(block?.dataset?.sourceLine);
  const end = Number(block?.dataset?.sourceEndLine || start);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return 0.5;
  }
  return clamp((lineNumber - start) / Math.max(1, end - start), 0, 1);
}

export function resolvePreviewBlockAnchor({ blockRect, blockHeight, rowRect, ratio }) {
  if (
    !Number.isFinite(blockRect?.left) ||
    !Number.isFinite(blockRect?.top) ||
    !Number.isFinite(rowRect?.left) ||
    !Number.isFinite(rowRect?.top) ||
    !Number.isFinite(blockHeight)
  ) {
    return null;
  }

  const blockWidth = Number.isFinite(blockRect.width) ? blockRect.width : 0;
  const inset = Math.min(10, Math.max(0, blockWidth / 2));
  return {
    x: Math.round(blockRect.left - rowRect.left + inset),
    y: blockRect.top - rowRect.top + (blockHeight * clamp(ratio, 0, 1)),
  };
}

function lineSpan(block) {
  return Number(block?.dataset?.sourceEndLine || block?.dataset?.sourceLine) - Number(block?.dataset?.sourceLine);
}

function previewSourceBlockFromTarget(target, preview) {
  const block = target?.closest?.("[data-source-line]");
  if (!block || !preview?.contains?.(block)) {
    return null;
  }
  return Number.isInteger(Number(block?.dataset?.sourceLine)) ? block : null;
}

function firstSelectableSourceLine(block) {
  const fencedCodeRange = fencedCodeVisibleRange(block);
  if (fencedCodeRange) {
    return fencedCodeRange.first;
  }
  return Number(block?.dataset?.sourceLine);
}

function fencedCodeBlockRatio(block) {
  const range = fencedCodeVisibleRange(block);
  if (!range) {
    return null;
  }
  return 0.5;
}

function fencedCodeVisibleRange(block) {
  const nodeType = block?.dataset?.mdNodeType;
  if (nodeType !== "code" && nodeType !== "mermaid") {
    return null;
  }

  const start = Number(block?.dataset?.sourceLine);
  const end = Number(block?.dataset?.sourceEndLine || start);
  if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start) {
    return null;
  }

  const visibleLineCount = visibleCodeLineCount(block);
  if (visibleLineCount <= 0 || (end - start + 1) !== visibleLineCount + 2) {
    return null;
  }

  return {
    first: start + 1,
    last: end - 1,
    count: visibleLineCount,
  };
}

function visibleCodeLineCount(block) {
  if (typeof block?.textContent !== "string") {
    return 0;
  }

  const text = block.textContent.endsWith("\n")
    ? block.textContent.slice(0, -1)
    : block.textContent;
  return text.length > 0 ? text.split("\n").length : 0;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
