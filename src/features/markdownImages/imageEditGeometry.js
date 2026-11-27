// Source: fixed main Sources/UI/Components/MarkdownImageEditSheet.swift.
// Crop rectangles are normalized to the displayed (rotated) image, origin top-left.
export const MIN_SELECTION = 24;
const HANDLE_SIZE = 10;
export const HANDLES = ['topLeft', 'top', 'topRight', 'right', 'bottomRight', 'bottom', 'bottomLeft', 'left'];

export function rotatedSize(width, height, quarterTurns) {
  return quarterTurns % 2 ? { width: height, height: width } : { width, height };
}

export function aspectFitRect(content, bounds) {
  if (!(content.width > 0) || !(content.height > 0)) return bounds;
  const scale = Math.min(bounds.width / content.width, bounds.height / content.height);
  const width = content.width * scale, height = content.height * scale;
  return { x: bounds.x + (bounds.width - width) / 2, y: bounds.y + (bounds.height - height) / 2, width, height };
}

export function croppedPixelSize(size, crop) {
  if (!crop) return size;
  return { width: Math.max(1, Math.round(size.width * crop.width)), height: Math.max(1, Math.round(size.height * crop.height)) };
}

export function heightForWidth(width, cropped) {
  const ratio = Math.max(1, cropped.width) / Math.max(1, cropped.height);
  return Math.max(1, Math.round(Math.max(1, width) / ratio));
}
export function widthForHeight(height, cropped) {
  const ratio = Math.max(1, cropped.width) / Math.max(1, cropped.height);
  return Math.max(1, Math.round(Math.max(1, height) * ratio));
}
// The original accepts at most five digits.
export const numericText = value => String(value ?? '').replace(/\D/gu, '').slice(0, 5);
export function sliderRange(targetWidth, cropped) {
  return { min: 32, max: Math.max(32, Math.max(targetWidth, Math.round(cropped.width * 3))) };
}

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
export const clampPoint = (point, display) => ({
  x: clamp(point.x, display.x, display.x + display.width), y: clamp(point.y, display.y, display.y + display.height),
});

export function toDisplay(crop, display) {
  return { x: display.x + crop.x * display.width, y: display.y + crop.y * display.height,
    width: crop.width * display.width, height: crop.height * display.height };
}

export function toNormalized(rect, display) {
  const left = Math.max(rect.x, display.x), top = Math.max(rect.y, display.y);
  const right = Math.min(rect.x + rect.width, display.x + display.width), bottom = Math.min(rect.y + rect.height, display.y + display.height);
  return {
    x: clamp((left - display.x) / display.width, 0, 1), y: clamp((top - display.y) / display.height, 0, 1),
    width: clamp((right - left) / display.width, 0.001, 1), height: clamp((bottom - top) / display.height, 0.001, 1),
  };
}

export function handlePosition(handle, rect) {
  const right = rect.x + rect.width, bottom = rect.y + rect.height, midX = rect.x + rect.width / 2, midY = rect.y + rect.height / 2;
  return { topLeft: { x: rect.x, y: rect.y }, top: { x: midX, y: rect.y }, topRight: { x: right, y: rect.y }, right: { x: right, y: midY },
    bottomRight: { x: right, y: bottom }, bottom: { x: midX, y: bottom }, bottomLeft: { x: rect.x, y: bottom }, left: { x: rect.x, y: midY } }[handle];
}

export function handleAt(point, rect) {
  return HANDLES.find(handle => {
    const position = handlePosition(handle, rect);
    return Math.hypot(position.x - point.x, position.y - point.y) <= HANDLE_SIZE * 2.4;
  }) ?? null;
}

const contains = (rect, point) => point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;

/** Starts a drag: resize a handle, move the box, or draw a new one. */
export function beginDrag(start, crop, display) {
  const point = clampPoint(start, display), selection = crop ? toDisplay(crop, display) : null;
  const handle = selection && handleAt(point, selection);
  if (handle) return { mode: 'resize', handle, startRect: selection };
  if (selection && contains(selection, point)) return { mode: 'move', startRect: selection, startPoint: point };
  if (contains(display, point)) return { mode: 'create', startPoint: point };
  return null;
}

/** Returns the new normalized crop (or null) for the current pointer position. */
export function updateDrag(drag, current, display) {
  const point = clampPoint(current, display);
  if (drag.mode === 'create') {
    const rect = { x: Math.min(drag.startPoint.x, point.x), y: Math.min(drag.startPoint.y, point.y),
      width: Math.abs(point.x - drag.startPoint.x), height: Math.abs(point.y - drag.startPoint.y) };
    return rect.width >= MIN_SELECTION && rect.height >= MIN_SELECTION ? toNormalized(rect, display) : null;
  }
  if (drag.mode === 'move') {
    const rect = { ...drag.startRect, x: drag.startRect.x + point.x - drag.startPoint.x, y: drag.startRect.y + point.y - drag.startPoint.y };
    rect.x = Math.min(Math.max(display.x, rect.x), display.x + display.width - rect.width);
    rect.y = Math.min(Math.max(display.y, rect.y), display.y + display.height - rect.height);
    return toNormalized(rect, display);
  }
  const { handle, startRect } = drag;
  let minX = startRect.x, maxX = startRect.x + startRect.width, minY = startRect.y, maxY = startRect.y + startRect.height;
  if (['topLeft', 'bottomLeft', 'left'].includes(handle)) minX = Math.min(Math.max(display.x, point.x), maxX - MIN_SELECTION);
  if (['topRight', 'bottomRight', 'right'].includes(handle)) maxX = Math.max(Math.min(display.x + display.width, point.x), minX + MIN_SELECTION);
  if (['topLeft', 'topRight', 'top'].includes(handle)) minY = Math.min(Math.max(display.y, point.y), maxY - MIN_SELECTION);
  if (['bottomLeft', 'bottomRight', 'bottom'].includes(handle)) maxY = Math.max(Math.min(display.y + display.height, point.y), minY + MIN_SELECTION);
  return toNormalized({ x: minX, y: minY, width: maxX - minX, height: maxY - minY }, display);
}
