// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/useHTMLLinkedTagEditing.js.
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createHTMLLinkedTagSynchronizer } from "./linkedTagSynchronizer.js";
import {
  readStoredHTMLLinkedTagEditing,
  writeStoredHTMLLinkedTagEditing,
} from "./linkedTagEditing.js";

export function useHTMLLinkedTagEditing({ editorRef, isLargeModel }) {
  const [enabled, setEnabled] = useState(() => (
    readStoredHTMLLinkedTagEditing(globalThis.localStorage)
  ));
  const enabledRef = useRef(enabled);

  const isAllowedForModel = useCallback(model => {
    if (!model || model.isDisposed() || model.getLanguageId() !== "html") {
      return false;
    }
    return !isLargeModel(model);
  }, [isLargeModel]);

  const synchronizer = useMemo(() => createHTMLLinkedTagSynchronizer(
    isAllowedForModel, () => enabledRef.current
  ), [isAllowedForModel]);

  useLayoutEffect(() => {
    const editor = editorRef.current;
    const reset = () => synchronizer.reset(editor?.getModel());
    reset();
    const subscription = editor?.onDidChangeModel(reset);
    return () => {
      subscription?.dispose();
      synchronizer.reset(null);
    };
  }, [editorRef, synchronizer]);

  const toggle = useCallback(() => {
    const next = !enabledRef.current;
    enabledRef.current = next;
    setEnabled(next);
    writeStoredHTMLLinkedTagEditing(globalThis.localStorage, next);
  }, []);

  return { enabled, synchronize: synchronizer.synchronize, toggle };
}
