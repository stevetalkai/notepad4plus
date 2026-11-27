import { useLayoutEffect, useRef, useState } from 'react';

export const SEARCH_RESULTS_DEFAULT_HEIGHT = 220;
export const SEARCH_RESULTS_HANDLE_HEIGHT = 18;
export const SEARCH_RESULTS_MIN_HEIGHT = 120;
export const SEARCH_RESULTS_EDITOR_MIN_HEIGHT = 96;

export function searchResultsHeightRange(totalHeight) {
  const max = Math.max(0, totalHeight - SEARCH_RESULTS_HANDLE_HEIGHT - SEARCH_RESULTS_EDITOR_MIN_HEIGHT);
  return { min: Math.min(SEARCH_RESULTS_MIN_HEIGHT, max), max };
}

export function clampSearchResultsHeight(height, totalHeight) {
  const { min, max } = searchResultsHeightRange(totalHeight);
  return Math.min(max, Math.max(min, height));
}

export function installSearchResultsResize(event, onPosition, onFinish) {
  if (event.button !== 0 || event.isPrimary === false) return null;
  const handle = event.currentTarget, owner = handle.ownerDocument, window = owner.defaultView;
  const pointerId = event.pointerId;
  let active = true;
  const cleanup = () => {
    if (!active) return;
    active = false;
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel); window.removeEventListener('blur', cleanup);
    window.removeEventListener('resize', cleanup); owner.removeEventListener('visibilitychange', cleanup);
    handle.removeEventListener('lostpointercapture', cancel);
    if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
    onFinish();
  };
  const matches = next => active && next.pointerId === pointerId;
  const move = next => {
    if (!matches(next)) return;
    if (next.pointerType !== 'touch' && !(next.buttons & 1)) { cleanup(); return; }
    next.preventDefault?.(); onPosition(next.clientY);
  };
  const up = next => { if (matches(next)) { onPosition(next.clientY); cleanup(); } };
  const cancel = next => { if (matches(next)) cleanup(); };
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel); window.addEventListener('blur', cleanup);
  window.addEventListener('resize', cleanup); owner.addEventListener('visibilitychange', cleanup);
  handle.addEventListener('lostpointercapture', cancel);
  try { handle.setPointerCapture?.(pointerId); } catch { /* The global listeners still stop this drag. */ }
  event.preventDefault?.();
  return cleanup;
}

export function useSearchResultsResize(ref) {
  const [height, setHeight] = useState(SEARCH_RESULTS_DEFAULT_HEIGHT), [dragging, setDragging] = useState(false);
  const [totalHeight, setTotalHeight] = useState(0);
  const stop = useRef(null);
  const measureTotalHeight = () => {
    const host = ref.current, editor = host?.previousElementSibling;
    if (!host || !editor) return 0;
    const combined = host.getBoundingClientRect().height + editor.getBoundingClientRect().height;
    const parent = host.parentElement;
    const otherHeight = [...parent.children].filter(child => child !== host && child !== editor)
      .reduce((sum, child) => sum + child.getBoundingClientRect().height, 0);
    // A short window may initially leave the old 220px panel overflowing the parent.
    return Math.min(combined, Math.max(0, parent.clientHeight - otherHeight));
  };
  const resize = next => {
    const measured = measureTotalHeight();
    setTotalHeight(measured); setHeight(clampSearchResultsHeight(next, measured));
  };
  useLayoutEffect(() => {
    const window = ref.current.ownerDocument.defaultView;
    const update = () => {
      const measured = measureTotalHeight();
      setTotalHeight(measured); setHeight(previous => clampSearchResultsHeight(previous, measured));
    };
    const observer = window.ResizeObserver ? new window.ResizeObserver(update) : null;
    observer?.observe(ref.current.parentElement);
    window.addEventListener('resize', update);
    update();
    return () => { stop.current?.(); observer?.disconnect(); window.removeEventListener('resize', update); };
  }, []);
  const range = searchResultsHeightRange(totalHeight);
  return { height, dragging, min: range.min, max: range.max,
    onPointerDown(event) {
      if (stop.current) return;
      const start = height, origin = event.clientY;
      stop.current = installSearchResultsResize(event, y => { setDragging(true); resize(start + origin - y); },
        () => { stop.current = null; setDragging(false); });
    },
    onDoubleClick() { stop.current?.(); resize(SEARCH_RESULTS_DEFAULT_HEIGHT); },
    onKeyDown(event) {
      const next = event.key === 'ArrowUp' ? height + 20 : event.key === 'ArrowDown' ? height - 20
        : event.key === 'Home' ? range.min : event.key === 'End' ? range.max : null;
      if (next !== null) { event.preventDefault(); resize(next); }
    },
  };
}
