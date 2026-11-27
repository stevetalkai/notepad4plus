import { useEffect, useRef } from 'react';

export function useMarkdownFormDialog() {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    const input = dialog.querySelector('[data-default-focus]'); input?.focus(); input?.select();
    return () => dialog.close();
  }, []);
  return ref;
}
export function markdownDialogBackdrop(event, onCancel) {
  if (event.target !== event.currentTarget) return;
  const rect = event.currentTarget.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onCancel();
}
export function markdownFormComposition(event) {
  if ((event.key === 'Enter' || event.key === 'Escape') && (event.nativeEvent?.isComposing || event.keyCode === 229)) event.preventDefault();
}
