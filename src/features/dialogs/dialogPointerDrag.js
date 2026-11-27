import { DIALOG_DRAG_DISTANCE } from './dialogPlacement.js';

const interactiveSelector = 'button, a, input, textarea, select, summary, [role="button"], [role="link"], [contenteditable], [data-no-dialog-drag]';
export function isDialogDragHandleTarget(target) {
  const element = target?.closest ? target : target?.parentElement;
  return !!element && !element.closest(interactiveSelector);
}

export function installDialogPointerDrag(event, startOffset, onPosition, onFinish = () => {}) {
  if (event.button !== 0 || event.isPrimary === false || !isDialogDragHandleTarget(event.target)) return null;
  const handle = event.currentTarget;
  const owner = handle.ownerDocument, window = owner.defaultView;
  const pointerId = event.pointerId, pointerType = event.pointerType ?? 'mouse';
  const start = { x: event.clientX, y: event.clientY };
  let active = true, dragging = false;
  const matches = (next) => active && next.pointerId === pointerId;
  const cleanup = () => {
    if (!active) return;
    active = false;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('blur', cleanup);
    window.removeEventListener('resize', cleanup);
    owner.removeEventListener('visibilitychange', cleanup);
    handle.removeEventListener('lostpointercapture', cancel);
    if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
    onFinish();
  };
  const position = (next) => {
    const x = next.clientX - start.x, y = next.clientY - start.y;
    if (!dragging && Math.hypot(x, y) < DIALOG_DRAG_DISTANCE) return;
    dragging = true;
    onPosition({ x: startOffset.x + x, y: startOffset.y + y });
  };
  const move = (next) => {
    if (!matches(next)) return;
    if (pointerType !== 'touch' && !(next.buttons & 1)) { cleanup(); return; }
    next.preventDefault?.(); position(next);
  };
  const up = (next) => { if (matches(next)) { position(next); cleanup(); } };
  const cancel = (next) => { if (matches(next)) cleanup(); };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('blur', cleanup);
  window.addEventListener('resize', cleanup);
  owner.addEventListener('visibilitychange', cleanup);
  handle.addEventListener('lostpointercapture', cancel);
  // Global listeners still stop the drag if capture is unavailable or has just expired.
  try { handle.setPointerCapture?.(pointerId); } catch { /* Pointer no longer active. */ }
  event.preventDefault?.();
  return cleanup;
}
