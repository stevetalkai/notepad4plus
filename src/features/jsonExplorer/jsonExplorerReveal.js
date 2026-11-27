export function jsonModelLength(model) {
  return Math.max(model.getValueLength?.() ?? String(model.getValue?.() ?? '').length,
    model.getDocumentLength?.() ?? 0);
}

export function revealJSONRange(editor, model, startOffset, endOffset, focus = false, isCurrent = () => true) {
  if (!editor || !model || !isCurrent() || editor.getModel() !== model || model.isDisposed?.()) return false;
  const maximum = model.getValueLength?.() ?? model.getValue().length;
  const start = model.getPositionAt(Math.max(0, Math.min(maximum, startOffset)));
  const end = model.getPositionAt(Math.max(0, Math.min(maximum, Math.max(startOffset, endOffset))));
  const range = { startLineNumber: start.lineNumber, startColumn: start.column,
    endLineNumber: end.lineNumber, endColumn: end.column };
  editor.setSelection(range);
  if (!isCurrent() || editor.getModel() !== model) return false;
  editor.revealRangeInCenterIfOutsideViewport(range);
  if (!isCurrent() || editor.getModel() !== model) return false;
  if (focus) editor.focus();
  return isCurrent() && editor.getModel() === model;
}

// main reveals a property's key, a scalar's full value, or the start of a container.
export function revealJSONNode(editor, model, node, focus, isCurrent) {
  const key = Number.isInteger(node.keyStartOffset) && Number.isInteger(node.keyEndOffset);
  return revealJSONRange(editor, model, key ? node.keyStartOffset : node.startOffset,
    key ? node.keyEndOffset : node.children.length ? node.startOffset : node.endOffset, focus, isCurrent);
}
