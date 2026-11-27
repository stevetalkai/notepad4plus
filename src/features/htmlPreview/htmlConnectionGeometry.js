// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/htmlConnectionGeometry.js.
import { resolveConnectionGeometry } from "../markdownPreview/connectionGeometry.js";

export function resolveHTMLConnectionGeometry({
  editorRect,
  editorVisiblePosition,
  frameRect,
  previewElementRect,
  rowRect,
}) {
  if (
    !validRect(editorRect)
    || !validRect(frameRect)
    || !validRect(previewElementRect)
    || !validRect(rowRect)
    || !Number.isFinite(editorVisiblePosition?.top)
    || !Number.isFinite(editorVisiblePosition?.height)
    || frameRect.width <= 0
  ) {
    return null;
  }

  const scale = frameRect.width / previewElementRect.viewportWidth;
  if (!Number.isFinite(scale) || scale <= 0) {
    return null;
  }

  const visibleLeft = Math.max(0, previewElementRect.left);
  const visibleRight = Math.min(previewElementRect.viewportWidth, previewElementRect.right);
  const visibleTop = Math.max(0, previewElementRect.top);
  const visibleBottom = Math.min(previewElementRect.viewportHeight, previewElementRect.bottom);
  if (visibleRight <= visibleLeft || visibleBottom <= visibleTop) {
    return null;
  }

  const editorAnchor = {
    x: editorRect.right - rowRect.left - 10,
    y: editorRect.top - rowRect.top
      + editorVisiblePosition.top
      + (editorVisiblePosition.height / 2),
  };
  const previewAnchor = {
    x: frameRect.left - rowRect.left + (visibleLeft * scale) + Math.min(10, (visibleRight - visibleLeft) * scale / 2),
    y: frameRect.top - rowRect.top + (((visibleTop + visibleBottom) / 2) * scale),
  };
  const geometry = resolveConnectionGeometry({ editorAnchor, previewAnchor });
  if (
    !geometry
    || !visibleY(geometry.editorDot.y, rowRect.height)
    || !visibleY(geometry.previewDot.y, rowRect.height)
  ) {
    return null;
  }

  return {
    ...geometry,
    width: Math.round(rowRect.width),
    height: Math.round(rowRect.height),
  };
}

function validRect(rect) {
  return Number.isFinite(rect?.left)
    && Number.isFinite(rect?.top)
    && Number.isFinite(rect?.right)
    && Number.isFinite(rect?.width)
    && Number.isFinite(rect?.height);
}

function visibleY(value, height) {
  return Number.isFinite(value) && value >= 0 && value <= height;
}
