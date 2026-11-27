// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/useHTMLQuickEdit.js.
import { useCallback } from "react";
import { buildHTMLQuickEdit } from "./htmlQuickEdits.js";

export function useHTMLQuickEdit({ editorRef, focusEditor }) {
  const applyHTMLQuickEdit = useCallback(actionID => {
    const editor = editorRef.current;
    const model = editor?.getModel?.();
    if (!editor || !model || model.getLanguageId?.() !== "html") {
      focusEditor();
      return false;
    }

    const editorSelections = editor.getSelections?.();
    const selections = Array.isArray(editorSelections) && editorSelections.length > 0
      ? editorSelections
      : [editor.getSelection?.()].filter(Boolean);
    const operations = selections.map((selection, index) => {
      const startOffset = model.getOffsetAt({
        lineNumber: selection.startLineNumber,
        column: selection.startColumn,
      });
      const endOffset = model.getOffsetAt({
        lineNumber: selection.endLineNumber,
        column: selection.endColumn,
      });
      const quickEdit = buildHTMLQuickEdit(
        actionID,
        model.getValueInRange(selection)
      );
      return quickEdit ? {
        index,
        selection,
        startOffset,
        endOffset,
        quickEdit,
      } : null;
    }).filter(Boolean);
    if (operations.length === 0) {
      focusEditor();
      return false;
    }

    editor.pushUndoStop?.();
    const didApply = editor.executeEdits?.(
      "html-quick-edit",
      operations.map(operation => ({
        range: operation.selection,
        text: operation.quickEdit.text,
        forceMoveMarkers: true,
      }))
    );
    editor.pushUndoStop?.();
    if (didApply === false) {
      focusEditor();
      return false;
    }

    const resultingSelections = resultingSelectionOffsets(operations)
      .sort((left, right) => left.index - right.index)
      .map(result => {
        const start = model.getPositionAt(result.startOffset);
        const end = model.getPositionAt(result.endOffset);
        return {
          selectionStartLineNumber: start.lineNumber,
          selectionStartColumn: start.column,
          positionLineNumber: end.lineNumber,
          positionColumn: end.column,
          startLineNumber: start.lineNumber,
          startColumn: start.column,
          endLineNumber: end.lineNumber,
          endColumn: end.column,
        };
      });
    editor.setSelections?.(resultingSelections);
    const firstPosition = resultingSelections[0];
    if (firstPosition) {
      editor.revealPositionInCenterIfOutsideViewport?.({
        lineNumber: firstPosition.startLineNumber,
        column: firstPosition.startColumn,
      });
    }
    focusEditor();
    return true;
  }, [editorRef, focusEditor]);

  return { applyHTMLQuickEdit };
}

function resultingSelectionOffsets(operations) {
  const sorted = [...operations].sort((left, right) => (
    left.startOffset - right.startOffset || left.endOffset - right.endOffset
  ));
  let offsetChange = 0;
  return sorted.map(operation => {
    const insertedStart = operation.startOffset + offsetChange;
    const result = {
      index: operation.index,
      startOffset: insertedStart + operation.quickEdit.selectionStart,
      endOffset: insertedStart + operation.quickEdit.selectionEnd,
    };
    offsetChange += operation.quickEdit.text.length
      - (operation.endOffset - operation.startOffset);
    return result;
  });
}
