// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/HTMLPreviewFeature.jsx.
// Tauri wiring: the primary editor comes from SplitEditors, Monaco from the
// shared runtime, and the page itself from HTMLPreviewController's native URL.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { monaco } from "../editor/runtime.js";
import { useLocale } from "../../i18n/useLocale.js";
import { HTMLConnectionOverlay } from "./HTMLConnectionOverlay.jsx";
import { HTMLDevicePreview } from "./HTMLDevicePreview.jsx";
import { HTMLInspectionDialog } from "./HTMLInspectionDialog.jsx";
import { createHTMLResourceFetch } from "./htmlResourceFetch.js";
import { useHTMLInspection } from "./useHTMLInspection.js";
import { useHTMLLinkedTagEditing } from "./useHTMLLinkedTagEditing.js";
import { useHTMLPreviewLocator } from "./useHTMLPreviewLocator.js";
import { useHTMLQuickEdit } from "./useHTMLQuickEdit.js";
import { useHTMLSourceNavigation } from "./useHTMLSourceNavigation.js";

const isLargeModel = model => !!model?.performanceLarge;

export default function HTMLPreviewFeature({ state, controller, split,
  rowRef, editorElementRef, connectionEnabled = true }) {
  const splitController = split.controller ?? split;
  const editorRef = splitController.primaryEditor, iframeRef = useRef(null);
  const monacoRef = useRef(monaco), locale = useLocale();
  const interfaceLanguages = useMemo(() => [locale], [locale]);
  const interfaceLanguagesRef = useRef(interfaceLanguages); interfaceLanguagesRef.current = interfaceLanguages;
  const baseURL = state.url ? state.url.replace(/[^/]*$/u, "") : "";
  const previewBaseURLRef = useRef(""), resourceFetchRef = useRef(undefined);
  const documentPath = controller.context?.path ?? null;
  previewBaseURLRef.current = documentPath ? baseURL : "";
  resourceFetchRef.current = createHTMLResourceFetch({ platform: controller.platform,
    documentId: documentPath ? state.documentId : null, baseURL: previewBaseURLRef.current });
  const focusEditor = useCallback(() => { splitController.focus("primary"); }, [splitController]);
  const [locatorEnabled, setLocatorEnabled] = useState(false);
  const inspection = useHTMLInspection({ editorRef, monacoRef, interfaceLanguagesRef, previewBaseURLRef, resourceFetchRef, focusEditor });
  const { applyHTMLQuickEdit } = useHTMLQuickEdit({ editorRef, focusEditor });
  const { revealHTMLSourceNode } = useHTMLSourceNavigation({ editorRef, focusEditor });
  const { revealHTMLPreviewElement } = useHTMLPreviewLocator({ enabled: locatorEnabled, editorRef, focusEditor, iframeRef });
  const linked = useHTMLLinkedTagEditing({ editorRef, isLargeModel });
  const { clearAllHTMLInspectionMarkers } = inspection;

  // The original App forwarded each primary-editor change to the synchronizer.
  useEffect(() => {
    const editor = editorRef.current;
    const subscription = editor?.onDidChangeModelContent?.(event => linked.synchronize(monaco, editor.getModel(), event));
    return () => subscription?.dispose?.();
  }, [editorRef, linked.synchronize, state.documentId]);
  useEffect(() => () => clearAllHTMLInspectionMarkers(), [clearAllHTMLInspectionMarkers]);

  const overlayTarget = rowRef.current, dialogTarget = globalThis.document?.body;
  return <>
    <HTMLDevicePreview documentID={state.documentId} interfaceLanguages={interfaceLanguages}
      linkedTagEditingEnabled={linked.enabled} onApplyHTMLQuickEdit={applyHTMLQuickEdit}
      onInspectHTML={inspection.openHTMLInspection} onInspectHTMLResources={inspection.openHTMLResourceInspection}
      onLocatorEnabledChange={setLocatorEnabled}
      onRevealHTMLPreviewElement={revealHTMLPreviewElement} onRevealHTMLSourceNode={revealHTMLSourceNode}
      onToggleLinkedTagEditing={linked.toggle} onDocument={controller.publishDocument} previewFrameRef={iframeRef}
      source={state.source} src={state.url} srcDoc={state.srcDoc} />
    {overlayTarget && createPortal(<HTMLConnectionOverlay editorElementRef={editorElementRef} editorRef={editorRef}
      editorRowRef={rowRef} enabled={locatorEnabled && connectionEnabled} iframeRef={iframeRef} />, overlayTarget)}
    {dialogTarget && createPortal(<HTMLInspectionDialog dialog={inspection.htmlInspectionDialog}
      onCancel={inspection.cancelHTMLInspection} onReport={inspection.applyHTMLInspectionReport}
      onReveal={inspection.revealHTMLInspectionIssue} />, dialogTarget)}
  </>;
}
