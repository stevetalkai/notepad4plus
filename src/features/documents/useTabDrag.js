import { useEffect, useRef, useState } from 'react';
import { TabDrag, tabDragScrollDelta } from './TabDrag.js';

export function useTabDrag(scrollRef, documents, onMove, busy = false) {
  const controller = useRef(null);
  if (!controller.current) controller.current = new TabDrag();
  const drag = controller.current;
  const frame = useRef(null);
  const lastScrollTime = useRef(0);
  const suppressClick = useRef(false);
  const callbacks = useRef({ documents, onMove, busy });
  callbacks.current = { documents, onMove, busy };
  const [preview, setPreview] = useState(null);
  const matches = (event) => !event || event.pointerId === undefined || event.pointerId === drag.current?.pointerId;
  const cleanup = (current, notify = true) => {
    if (current?.active) suppressClick.current = true;
    if (current && scrollRef.current?.hasPointerCapture(current.pointerId)) scrollRef.current.releasePointerCapture(current.pointerId);
    cancelAnimationFrame(frame.current); frame.current = null;
    if (notify) setPreview(null);
  };
  const stop = (event, notify = true) => {
    if (!matches(event)) return;
    const current = drag.current;
    drag.cancel();
    cleanup(current, notify);
  };

  const geometry = () => {
    const container = scrollRef.current;
    if (!container) return null;
    return { container, orderedIds: callbacks.current.documents.map(({ id }) => id),
      frames: new Map([...container.querySelectorAll('[data-document-id]')]
        .map((tab) => [tab.dataset.documentId, tab.getBoundingClientRect()])) };
  };
  const refresh = () => {
    const next = geometry();
    if (!next) { stop(); return; }
    const result = drag.preview(next.orderedIds, next.frames, next.container.scrollLeft);
    if (!result) { stop(); return; }
    setPreview({ ...result, indicatorX: result.indicatorX === null ? null
      : result.indicatorX - next.container.getBoundingClientRect().left + next.container.scrollLeft });
  };
  const finish = (event) => {
    if (!matches(event) || !drag.current) return;
    if (callbacks.current.busy || !drag.current.active) { stop(event); return; }
    drag.move(event.clientX, event.clientY);
    const next = geometry();
    const current = drag.current;
    const result = next ? drag.finish(next.orderedIds, next.frames, next.container.scrollLeft) : null;
    if (!next) drag.cancel();
    // Cleanup before publishing the new order, including pointer-capture loss.
    cleanup(current);
    if (result) callbacks.current.onMove(result.id, result.index);
  };

  const scroll = (time) => {
    const current = drag.current;
    const container = scrollRef.current;
    if (!current?.active || !container) return;
    if (time - lastScrollTime.current >= 16) {
      lastScrollTime.current = time;
      const delta = tabDragScrollDelta(current.x, container.getBoundingClientRect(), container.scrollLeft, container.scrollWidth);
      if (delta) { container.scrollLeft += delta; refresh(); }
    }
    if (drag.current?.active) frame.current = requestAnimationFrame(scroll);
  };
  const move = (event) => {
    const current = drag.current;
    if (!current || !matches(event)) return;
    if (!(event.buttons & 1) || callbacks.current.busy) { stop(event); return; }
    const wasActive = current.active;
    drag.move(event.clientX, event.clientY);
    if (!wasActive && current.active) {
      scrollRef.current?.setPointerCapture(current.pointerId);
      frame.current = requestAnimationFrame(scroll);
    }
    if (current.active) { event.preventDefault(); refresh(); }
  };
  useEffect(() => {
    window.addEventListener('blur', stop);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', stop);
    const escape = (event) => { if (event.key === 'Escape') stop(); };
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('blur', stop);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('keydown', escape);
      stop(undefined, false);
    };
  }, []);
  useEffect(() => {
    if (drag.current && !documents.some(({ id }) => id === drag.current.id)) stop();
  }, [documents]);
  return {
    dragging: preview?.id ?? null, offset: preview?.offset ?? 0, insertionX: preview?.indicatorX ?? null,
    stop, finish, prepareClick: () => { suppressClick.current = false; },
    start(event, id) {
      if (event.button !== 0 || event.target.closest('.tab-close')) return;
      const container = scrollRef.current;
      const tab = event.currentTarget;
      drag.begin({ id, x: event.clientX, y: event.clientY, pointerId: event.pointerId,
        frame: tab.getBoundingClientRect(), scrollLeft: container.scrollLeft });
    },
    click(event) {
      if (suppressClick.current) { event.preventDefault(); event.stopPropagation(); suppressClick.current = false; }
    },
  };
}
