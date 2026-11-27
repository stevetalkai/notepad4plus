// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/json/revealNode.js。
// 除本来源说明外，保留原模块内容。

export function revealIndexedNode(
  editor,
  monaco,
  node,
  shouldFocusEditor = false
) {
  const model = editor?.getModel?.();
  if (!editor || !model || !node) {
    return;
  }
  const hasKeyRange = Number.isInteger(node.keyStartOffset)
    && Number.isInteger(node.keyEndOffset);
  const isScalar = node.children.length === 0;
  const startOffset = hasKeyRange ? node.keyStartOffset : node.startOffset;
  const endOffset = hasKeyRange
    ? node.keyEndOffset
    : isScalar
      ? node.endOffset
      : node.startOffset;
  revealOffsetRange(
    editor,
    model,
    startOffset,
    endOffset,
    monaco,
    shouldFocusEditor
  );
}

export function revealOffsetRange(
  editor,
  model,
  rawStartOffset,
  rawEndOffset,
  monaco,
  shouldFocusEditor = false
) {
  if (!editor || !model) {
    return;
  }
  const maxOffset = modelTextLength(model);
  const startOffset = Math.max(0, Math.min(maxOffset, rawStartOffset));
  const endOffset = Math.max(startOffset, Math.min(maxOffset, rawEndOffset));
  const start = model.getPositionAt(startOffset);
  const end = model.getPositionAt(endOffset);
  const selection = {
    startLineNumber: start.lineNumber,
    startColumn: start.column,
    endLineNumber: end.lineNumber,
    endColumn: end.column,
  };
  editor.setSelection(selection);
  const range = monaco?.Range
    ? new monaco.Range(
      start.lineNumber,
      start.column,
      end.lineNumber,
      end.column
    )
    : selection;
  editor.revealRangeInCenterIfOutsideViewport(range);
  if (shouldFocusEditor) {
    editor.focus();
  }
}

export function modelTextLength(model) {
  return typeof model?.getValueLength === "function"
    ? model.getValueLength()
    : String(model?.getValue?.() ?? "").length;
}
