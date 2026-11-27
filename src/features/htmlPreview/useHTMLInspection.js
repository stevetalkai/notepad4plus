// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/useHTMLInspection.js.
import { useCallback, useRef, useState } from "react";
import {
  htmlInspectionIssueMessage,
  resolveHTMLInspectionLocalization,
} from "./inspectionLocalization.js";

const MARKER_OWNER = "notepad-html-inspection";

export function useHTMLInspection({
  editorRef,
  monacoRef,
  interfaceLanguagesRef,
  previewBaseURLRef,
  resourceFetchRef,
  focusEditor,
}) {
  const inspectedModelURIsRef = useRef(new Set());
  const [htmlInspectionDialog, setHTMLInspectionDialog] = useState(null);

  const clearHTMLInspectionMarkers = useCallback(model => {
    const monaco = monacoRef.current;
    const uri = model?.uri?.toString?.();
    if (!monaco || !model || !uri || !inspectedModelURIsRef.current.has(uri)) return;
    monaco.editor.setModelMarkers(model, MARKER_OWNER, []);
    inspectedModelURIsRef.current.delete(uri);
  }, [monacoRef]);

  const clearAllHTMLInspectionMarkers = useCallback(() => {
    const monaco = monacoRef.current;
    if (!monaco || inspectedModelURIsRef.current.size === 0) return;
    for (const model of monaco.editor.getModels()) {
      const uri = model?.uri?.toString?.();
      if (uri && inspectedModelURIsRef.current.has(uri)) {
        monaco.editor.setModelMarkers(model, MARKER_OWNER, []);
      }
    }
    inspectedModelURIsRef.current.clear();
  }, [monacoRef]);

  const openHTMLInspection = useCallback(() => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!editor || !model || model.getLanguageId() !== "html") return;

    clearHTMLInspectionMarkers(model);
    setHTMLInspectionDialog({
      source: model.getValue(),
      modelURI: model.uri.toString(),
      languages: interfaceLanguagesRef.current?.length > 0
        ? [...interfaceLanguagesRef.current]
        : undefined,
      runID: Date.now(),
      mode: "document",
    });
  }, [clearHTMLInspectionMarkers, editorRef, interfaceLanguagesRef]);

  const openHTMLResourceInspection = useCallback(() => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!editor || !model || model.getLanguageId() !== "html") return;

    clearHTMLInspectionMarkers(model);
    setHTMLInspectionDialog({
      source: model.getValue(),
      modelURI: model.uri.toString(),
      baseURL: previewBaseURLRef.current || "",
      fetchImpl: resourceFetchRef?.current,
      languages: interfaceLanguagesRef.current?.length > 0
        ? [...interfaceLanguagesRef.current]
        : undefined,
      runID: Date.now(),
      mode: "resources",
    });
  }, [clearHTMLInspectionMarkers, editorRef, interfaceLanguagesRef, previewBaseURLRef, resourceFetchRef]);

  const applyHTMLInspectionReport = useCallback((report, dialog) => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    const model = editor?.getModel();
    const modelURI = model?.uri?.toString?.();
    if (!editor || !monaco || !model || modelURI !== dialog?.modelURI) return;

    const localization = resolveHTMLInspectionLocalization(dialog.languages);
    const markerSource = dialog.mode === "resources"
      ? localization.resourceTitle
      : localization.title;
    const markers = report.issues.map(issue => {
      const start = model.getPositionAt(clampOffset(issue.startOffset, model.getValueLength()));
      const end = model.getPositionAt(clampOffset(issue.endOffset, model.getValueLength()));
      return {
        severity: markerSeverity(issue.severity, monaco),
        message: htmlInspectionIssueMessage(issue, localization),
        source: markerSource,
        startLineNumber: start.lineNumber,
        startColumn: start.column,
        endLineNumber: end.lineNumber,
        endColumn: end.lineNumber === start.lineNumber && end.column <= start.column
          ? start.column + 1
          : end.column,
      };
    });

    monaco.editor.setModelMarkers(model, MARKER_OWNER, markers);
    inspectedModelURIsRef.current.add(modelURI);
  }, [editorRef, monacoRef]);

  const cancelHTMLInspection = useCallback(() => {
    setHTMLInspectionDialog(null);
    focusEditor();
  }, [focusEditor]);

  const revealHTMLInspectionIssue = useCallback(issue => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!editor || !model) {
      setHTMLInspectionDialog(null);
      return;
    }

    const start = model.getPositionAt(clampOffset(issue?.startOffset, model.getValueLength()));
    const end = model.getPositionAt(clampOffset(issue?.endOffset, model.getValueLength()));
    setHTMLInspectionDialog(null);
    editor.setSelection({
      startLineNumber: start.lineNumber,
      startColumn: start.column,
      endLineNumber: end.lineNumber,
      endColumn: end.lineNumber === start.lineNumber && end.column <= start.column
        ? start.column + 1
        : end.column,
    });
    editor.revealLineInCenterIfOutsideViewport?.(start.lineNumber);
    focusEditor();
  }, [editorRef, focusEditor]);

  return {
    applyHTMLInspectionReport,
    cancelHTMLInspection,
    clearAllHTMLInspectionMarkers,
    clearHTMLInspectionMarkers,
    htmlInspectionDialog,
    openHTMLInspection,
    openHTMLResourceInspection,
    revealHTMLInspectionIssue,
  };
}

function markerSeverity(severity, monaco) {
  if (severity === "error") return monaco.MarkerSeverity.Error;
  if (severity === "warning") return monaco.MarkerSeverity.Warning;
  return monaco.MarkerSeverity.Info;
}

function clampOffset(value, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(max, Math.floor(number)));
}
