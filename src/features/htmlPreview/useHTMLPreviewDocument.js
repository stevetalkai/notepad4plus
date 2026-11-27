// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/useHTMLPreviewDocument.js.
import { useEffect } from "react";

export function writeHTMLPreviewDocument(iframe, html) {
  const target = iframe?.contentDocument;
  if (
    !target
    || typeof target.open !== "function"
    || typeof target.write !== "function"
    || typeof target.close !== "function"
  ) {
    return false;
  }

  target.open();
  target.write(String(html || ""));
  target.close();
  return true;
}

export function installHTMLPreviewDocument(iframe, html) {
  if (!iframe || typeof iframe.addEventListener !== "function") {
    return () => {};
  }

  let writeStarted = false;
  const write = () => {
    if (writeStarted) return;
    writeStarted = true;
    if (!writeHTMLPreviewDocument(iframe, html)) {
      writeStarted = false;
    }
  };

  iframe.addEventListener("load", write);
  write();
  return () => iframe.removeEventListener?.("load", write);
}

export function useHTMLPreviewDocument(iframeRef, html, enabled) {
  useEffect(() => {
    if (!enabled) return;
    return installHTMLPreviewDocument(iframeRef.current, html);
  }, [enabled, html, iframeRef]);
}
