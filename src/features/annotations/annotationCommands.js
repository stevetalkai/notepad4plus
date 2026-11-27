export function captureAnnotationTarget(store, documentId, editor, line = editor?.getPosition()?.lineNumber) {
  const document = store.getDocument(documentId);
  if (!document || document.model !== editor?.getModel() || !Number.isInteger(line)) return null;
  return Object.freeze({ documentId, model: document.model, line, editor });
}

export function isAnnotationTargetCurrent(store, target) {
  return !!target && store.getDocument(target.documentId)?.model === target.model && !target.model.isDisposed?.();
}

// An opened gutter menu belongs to its captured document, even after another pane gains focus.
export function runAnnotationCommand({ id, store, target, styleId }) {
  if (!isAnnotationTargetCurrent(store, target)) throw { code: 'documentChanged' };
  if (id === 'toggle-bookmark') return store.toggleBookmark(target.documentId, target.line);
  if (id === 'set-line-marker') return store.setMarker(target.documentId, target.line, styleId);
  if (id === 'remove-line-marker') return store.removeMarker(target.documentId, target.line);
  if (id !== 'next-bookmark' && id !== 'previous-bookmark') return false;
  const lines = store.getDocument(target.documentId).bookmarks.map((record) => record.line);
  if (!lines.length) return true;
  const line = id === 'next-bookmark' ? lines.find((value) => value > target.line) ?? lines[0]
    : [...lines].reverse().find((value) => value < target.line) ?? lines.at(-1);
  if (target.editor.getModel() !== target.model) throw { code: 'documentChanged' };
  target.editor.revealLineInCenter(line);
  target.editor.setPosition({ lineNumber: line, column: 1 }); target.editor.focus();
  return true;
}
