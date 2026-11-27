import { useLayoutEffect } from 'react';

export function useSearchPanelBackdrop(dialogRef, backdropRef) {
  useLayoutEffect(() => {
    const shell = dialogRef.current.closest('.app-shell');
    if (!shell) return;
    const window = shell.ownerDocument.defaultView;
    const place = () => {
      const bounds = shell.getBoundingClientRect();
      Object.assign(backdropRef.current.style, { left: `${bounds.left}px`, top: `${bounds.top}px`,
        width: `${bounds.width}px`, height: `${bounds.height}px` });
    };
    const observer = window.ResizeObserver ? new window.ResizeObserver(place) : null;
    observer?.observe(shell); window.addEventListener('resize', place); place();
    return () => { observer?.disconnect(); window.removeEventListener('resize', place); };
  }, []);
}
