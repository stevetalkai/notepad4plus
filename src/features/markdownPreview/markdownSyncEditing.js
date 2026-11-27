// Fixed main useMarkdownSyncEditing: restore scrolling, never an old selection.
export function keepEditorPositionWhile(editor, updateLayout) {
  const position = editor?.getPosition?.(), visible = position && editor.getScrolledVisiblePosition?.(position);
  const scrollTop = editor?.getScrollTop?.(), scrollLeft = editor?.getScrollLeft?.();
  const anchor = Number.isFinite(visible?.top) && visible.top >= 0
    && visible.top < (editor.getLayoutInfo?.().height ?? Infinity)
    ? position : { lineNumber: editor?.getVisibleRanges?.()[0]?.startLineNumber, column: 1 };
  const anchorTop = Number.isInteger(anchor?.lineNumber) ? editor.getTopForPosition?.(anchor.lineNumber, anchor.column) : null;
  updateLayout();
  const nextTop = Number.isFinite(anchorTop) ? editor.getTopForPosition?.(anchor.lineNumber, anchor.column) : null;
  if (Number.isFinite(scrollTop)) editor.setScrollPosition?.({ scrollTop: Math.max(0, scrollTop
    + (Number.isFinite(nextTop) ? nextTop - anchorTop : 0)), ...(Number.isFinite(scrollLeft) ? { scrollLeft } : {}) }, 1);
}
