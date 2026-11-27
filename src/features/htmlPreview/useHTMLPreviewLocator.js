// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/useHTMLPreviewLocator.js.
import { useCallback, useEffect, useRef } from "react";
import { HTML_LOCATOR_CHANNEL } from "./htmlPreviewLocator.js";

export function useHTMLPreviewLocator({ enabled, editorRef, focusEditor, iframeRef }) {
  const activeSourceOffsetRef = useRef(null);

  useEffect(() => {
    const editor = editorRef.current;
    if (!enabled || !editor) {
      activeSourceOffsetRef.current = null;
      return undefined;
    }

    const updateOffset = () => {
      const model = editor.getModel?.();
      const position = editor.getPosition?.();
      if (!model || model.getLanguageId?.() !== "html" || !position) {
        activeSourceOffsetRef.current = null;
        postHighlight(iframeRef.current, null);
        return;
      }
      const offset = model.getOffsetAt(position);
      if (activeSourceOffsetRef.current === offset) return;
      activeSourceOffsetRef.current = offset;
      postHighlight(iframeRef.current, offset);
    };
    updateOffset();
    const cursorDisposable = editor.onDidChangeCursorPosition?.(updateOffset);
    const modelDisposable = editor.onDidChangeModel?.(updateOffset);
    return () => {
      cursorDisposable?.dispose?.();
      modelDisposable?.dispose?.();
    };
  }, [editorRef, enabled, iframeRef]);

  const revealHTMLPreviewElement = useCallback(location => {
    const editor = editorRef.current;
    const model = editor?.getModel?.();
    if (!editor || !model || model.getLanguageId?.() !== "html") return false;

    const maximum = model.getValueLength();
    const startOffset = clampOffset(location?.startOffset, maximum);
    const endOffset = Math.max(startOffset + 1, clampOffset(location?.endOffset, maximum));
    const start = model.getPositionAt(startOffset);
    const end = model.getPositionAt(Math.min(endOffset, maximum));
    editor.setSelection?.({
      selectionStartLineNumber: end.lineNumber,
      selectionStartColumn: end.column,
      positionLineNumber: start.lineNumber,
      positionColumn: start.column,
      startLineNumber: start.lineNumber,
      startColumn: start.column,
      endLineNumber: end.lineNumber,
      endColumn: end.column,
    });
    editor.revealLineInCenterIfOutsideViewport?.(start.lineNumber);
    focusEditor();
    return true;
  }, [editorRef, focusEditor]);

  useEffect(() => {
    if (!enabled) return undefined;
    const handleMessage = event => {
      if (
        event.source !== iframeRef.current?.contentWindow
        || event.data?.channel !== HTML_LOCATOR_CHANNEL
      ) {
        return;
      }
      if (event.data.type === "select") {
        revealHTMLPreviewElement({
          startOffset: event.data.startOffset,
          endOffset: event.data.endOffset,
        });
      } else if (event.data.type === "ready") {
        postHighlight(iframeRef.current, activeSourceOffsetRef.current);
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [enabled, iframeRef, revealHTMLPreviewElement]);

  return { revealHTMLPreviewElement };
}

function postHighlight(iframe, offset) {
  iframe?.contentWindow?.postMessage({
    channel: HTML_LOCATOR_CHANNEL,
    type: "highlight",
    offset,
  }, "*");
}

function clampOffset(value, maximum) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(maximum, Math.floor(number)));
}
