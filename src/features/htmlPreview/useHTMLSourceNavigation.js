// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/useHTMLSourceNavigation.js.
import { useCallback } from "react";

export function useHTMLSourceNavigation({ editorRef, focusEditor }) {
  const revealHTMLSourceNode = useCallback(node => {
    const editor = editorRef.current;
    const model = editor?.getModel?.();
    if (!editor || !model || model.getLanguageId?.() !== "html") return false;

    const maxOffset = model.getValueLength();
    const startOffset = clampOffset(node?.startOffset, maxOffset);
    const endOffset = Math.max(startOffset + 1, clampOffset(node?.endOffset, maxOffset));
    const start = model.getPositionAt(startOffset);
    const end = model.getPositionAt(Math.min(endOffset, maxOffset));
    editor.setSelection?.({
      startLineNumber: start.lineNumber,
      startColumn: start.column,
      endLineNumber: end.lineNumber,
      endColumn: end.column,
    });
    editor.revealLineInCenterIfOutsideViewport?.(start.lineNumber);
    focusEditor();
    return true;
  }, [editorRef, focusEditor]);

  return { revealHTMLSourceNode };
}

function clampOffset(value, maximum) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(maximum, Math.floor(number)));
}
