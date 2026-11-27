import { useLayoutEffect, useRef } from 'react';
import { clampDialogOffset } from '../dialogs/dialogPlacement.js';
import { installDialogPointerDrag, isDialogDragHandleTarget } from '../dialogs/dialogPointerDrag.js';

export function useFolderSearchPanelDrag(ref, actions, visible) {
  const offset = useRef(actions.getPanelPosition()), stop = useRef(null), latest = useRef(actions); latest.current = actions;
  const place = next => {
    const dialog = ref.current;
    if (!dialog?.open) return;
    const window = dialog.ownerDocument.defaultView, bounds = dialog.getBoundingClientRect();
    offset.current = clampDialogOffset(next, bounds, { width: window.innerWidth, height: window.innerHeight });
    latest.current.setPanelPosition(offset.current);
    dialog.style.transform = `translate(${offset.current.x}px, ${offset.current.y}px)`;
  };
  useLayoutEffect(() => {
    const dialog = ref.current, window = dialog.ownerDocument.defaultView;
    const resize = () => { stop.current?.(); place(offset.current); };
    const observer = window.ResizeObserver ? new window.ResizeObserver(resize) : null;
    observer?.observe(dialog); window.addEventListener('resize', resize);
    return () => { stop.current?.(); observer?.disconnect(); window.removeEventListener('resize', resize); };
  }, []);
  useLayoutEffect(() => { if (visible) place(offset.current); else stop.current?.(); }, [visible]);
  return {
    onPointerDown(event) {
      if (stop.current) return;
      stop.current = installDialogPointerDrag(event, offset.current, next => {
        ref.current?.setAttribute('data-dialog-dragging', ''); place(next);
      }, () => { stop.current = null; ref.current?.removeAttribute('data-dialog-dragging'); });
    },
    onDoubleClick(event) { if (isDialogDragHandleTarget(event.target)) { stop.current?.(); place({ x: 0, y: 0 }); } },
  };
}
