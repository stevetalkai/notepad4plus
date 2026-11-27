import { captureAnnotationTarget } from './annotationCommands.js';

export function installAnnotations(editor, store, documentId, { onOpenMenu } = {}) {
  const id = () => typeof documentId === 'function' ? documentId() : documentId;
  const originalMargin = editor.getRawOptions?.().glyphMargin;
  editor.updateOptions({ glyphMargin: true });
  const context = editor.onContextMenu((event) => {
    if (![2, 3, 4].includes(event.target?.type)) return;
    const target = captureAnnotationTarget(store, id(), editor, event.target.position?.lineNumber);
    if (!target || !onOpenMenu) return;
    event.event?.preventDefault(); event.event?.stopPropagation();
    const browserEvent = event.event?.browserEvent ?? event.event;
    onOpenMenu({ ...target, clientX: browserEvent?.clientX ?? 0, clientY: browserEvent?.clientY ?? 0 });
  });
  return () => { context.dispose(); editor.updateOptions({ glyphMargin: originalMargin ?? false }); };
}
