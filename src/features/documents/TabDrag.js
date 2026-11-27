export const TAB_DRAG_MIN_DISTANCE = 6;
const AUTO_SCROLL_THRESHOLD = 52;
const AUTO_SCROLL_STEP = 18;

export function tabDragDestination(id, orderedIds, frames, centerX) {
  return orderedIds.filter((key) => key !== id).reduce((index, key) => {
    const frame = frames.get(key);
    return index + (frame && centerX > frame.left + frame.width / 2 ? 1 : 0);
  }, 0);
}

export function tabDragIndicator(id, orderedIds, frames, destination) {
  const remaining = orderedIds.filter((key) => key !== id);
  if (!remaining.length) return null;
  const index = Math.max(0, Math.min(remaining.length, destination));
  if (index === 0) return remaining.map((key) => frames.get(key)).find(Boolean)?.left ?? null;
  if (index === remaining.length) return remaining.map((key) => frames.get(key)).filter(Boolean).at(-1)?.right ?? null;
  return frames.get(remaining[index])?.left ?? frames.get(remaining[index - 1])?.right ?? null;
}

export function tabDragScrollDelta(pointerX, viewport, scrollLeft, scrollWidth) {
  if (viewport.width <= 1) return 0;
  if (pointerX < viewport.left + AUTO_SCROLL_THRESHOLD && scrollLeft > .5) return -AUTO_SCROLL_STEP;
  if (pointerX > viewport.right - AUTO_SCROLL_THRESHOLD && scrollLeft + viewport.width < scrollWidth - .5) return AUTO_SCROLL_STEP;
  return 0;
}

// Match main's drag geometry: the tab's center determines the destination,
// while its original place remains occupied until a completed pointer-up.
export class TabDrag {
  current = null;

  begin({ id, pointerId, x, y, frame, scrollLeft }) {
    this.current = { id, pointerId, x, y, startX: x, startY: y, startScrollLeft: scrollLeft,
      pointerToCenter: frame.left + frame.width / 2 - x, active: false };
  }

  move(x, y) {
    const current = this.current;
    if (!current) return;
    current.x = x;
    current.y = y;
    if (Math.hypot(x - current.startX, y - current.startY) >= TAB_DRAG_MIN_DISTANCE) current.active = true;
  }

  preview(orderedIds, frames, scrollLeft) {
    const current = this.current;
    if (!current?.active || !orderedIds.includes(current.id)) return null;
    const centerX = current.x + current.pointerToCenter;
    const index = tabDragDestination(current.id, orderedIds, frames, centerX);
    return { id: current.id, index, centerX,
      offset: current.x - current.startX + scrollLeft - current.startScrollLeft,
      indicatorX: tabDragIndicator(current.id, orderedIds, frames, index) };
  }

  finish(orderedIds, frames, scrollLeft) {
    const preview = this.preview(orderedIds, frames, scrollLeft);
    this.current = null;
    return preview && preview.index !== orderedIds.indexOf(preview.id) ? { id: preview.id, index: preview.index } : null;
  }

  cancel() { this.current = null; }
}
