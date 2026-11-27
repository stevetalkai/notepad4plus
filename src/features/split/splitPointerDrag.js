export function installSplitPointerDrag(event, onPosition, onFinish, axis = 'x') {
  const handle = event.currentTarget;
  const owner = handle.ownerDocument;
  const window = owner.defaultView;
  const pointerId = event.pointerId;
  let active = true;
  const matches = (next) => active && next.pointerId === pointerId;
  const cleanup = () => {
    if (!active) return;
    active = false;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('blur', cleanup);
    owner.removeEventListener('visibilitychange', cleanup);
    handle.removeEventListener('lostpointercapture', cancel);
    if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
    onFinish();
  };
  const move = (next) => {
    if (!matches(next)) return;
    if (!(next.buttons & 1)) { cleanup(); return; }
    onPosition(axis === 'y' ? next.clientY : next.clientX);
  };
  const up = (next) => { if (matches(next)) { onPosition(axis === 'y' ? next.clientY : next.clientX); cleanup(); } };
  const cancel = (next) => { if (matches(next)) cleanup(); };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('blur', cleanup);
  owner.addEventListener('visibilitychange', cleanup);
  handle.addEventListener('lostpointercapture', cancel);
  handle.setPointerCapture?.(pointerId);
  onPosition(axis === 'y' ? event.clientY : event.clientX);
  return cleanup;
}
