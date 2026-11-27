import { useEffect, useRef } from 'react';
import { clampDialogOffset } from './dialogPlacement.js';
import { installDialogPointerDrag, isDialogDragHandleTarget } from './dialogPointerDrag.js';

export function useDialogDrag(ref) {
  const offset = useRef({ x: 0, y: 0 });
  const stop = useRef(null);
  const place = (next) => {
    const dialog = ref.current;
    if (!dialog) return;
    const window = dialog.ownerDocument.defaultView;
    const { width, height } = dialog.getBoundingClientRect();
    offset.current = clampDialogOffset(next, { width, height }, { width: window.innerWidth, height: window.innerHeight });
    dialog.style.transform = `translate(${offset.current.x}px, ${offset.current.y}px)`;
  };
  useEffect(() => {
    const dialog = ref.current, window = dialog.ownerDocument.defaultView;
    const resize = () => { stop.current?.(); place(offset.current); };
    const observer = window.ResizeObserver ? new window.ResizeObserver(resize) : null;
    observer?.observe(dialog);
    window.addEventListener('resize', resize);
    return () => { stop.current?.(); observer?.disconnect(); window.removeEventListener('resize', resize); };
  }, []);
  return {
    onPointerDown(event) {
      if (stop.current) return;
      stop.current = installDialogPointerDrag(event, offset.current, (next) => {
        ref.current?.setAttribute('data-dialog-dragging', ''); place(next);
      }, () => { stop.current = null; ref.current?.removeAttribute('data-dialog-dragging'); });
    },
    onDoubleClick(event) {
      if (!isDialogDragHandleTarget(event.target)) return;
      stop.current?.(); place({ x: 0, y: 0 });
    },
  };
}
