// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/HTMLConnectionOverlay.jsx.
import { useCallback, useEffect, useRef, useState } from "react";
import { HTML_LOCATOR_CHANNEL } from "./htmlPreviewLocator.js";
import { resolveHTMLConnectionGeometry } from "./htmlConnectionGeometry.js";

export function HTMLConnectionOverlay({
  editorElementRef,
  editorRef,
  editorRowRef,
  enabled,
  iframeRef,
}) {
  const [geometry, setGeometry] = useState(null);
  const previewElementRectRef = useRef(null);
  const frameRef = useRef(null);

  const clear = useCallback(() => {
    previewElementRectRef.current = null;
    setGeometry(null);
  }, []);

  const refresh = useCallback(() => {
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current);
    }

    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null;
      const editor = editorRef.current;
      const position = editor?.getPosition?.();
      const next = enabled && position
        ? resolveHTMLConnectionGeometry({
            editorRect: editorElementRef.current?.getBoundingClientRect?.(),
            editorVisiblePosition: editor?.getScrolledVisiblePosition?.({
              lineNumber: position.lineNumber,
              column: position.column,
            }),
            frameRect: iframeRef.current?.getBoundingClientRect?.(),
            previewElementRect: previewElementRectRef.current,
            rowRect: editorRowRef.current?.getBoundingClientRect?.(),
          })
        : null;
      setGeometry(previous => sameGeometry(previous, next) ? previous : next);
    });
  }, [editorElementRef, editorRef, editorRowRef, enabled, iframeRef]);

  useEffect(() => {
    if (!enabled) {
      clear();
      return undefined;
    }

    const handleMessage = event => {
      if (
        event.source !== iframeRef.current?.contentWindow
        || event.data?.channel !== HTML_LOCATOR_CHANNEL
        || event.data?.type !== "position"
      ) {
        return;
      }
      previewElementRectRef.current = normalizedPreviewRect(event.data.rect);
      refresh();
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [clear, enabled, iframeRef, refresh]);

  useEffect(() => {
    if (!enabled) return undefined;
    const editor = editorRef.current;
    const cursorDisposable = editor?.onDidChangeCursorPosition?.(refresh);
    const scrollDisposable = editor?.onDidScrollChange?.(refresh);
    const modelDisposable = editor?.onDidChangeModel?.(clear);
    const observer = typeof ResizeObserver === "function"
      ? new ResizeObserver(refresh)
      : null;
    if (editorRowRef.current) observer?.observe(editorRowRef.current);
    if (iframeRef.current) observer?.observe(iframeRef.current);
    window.addEventListener("resize", refresh);
    return () => {
      cursorDisposable?.dispose?.();
      scrollDisposable?.dispose?.();
      modelDisposable?.dispose?.();
      observer?.disconnect();
      window.removeEventListener("resize", refresh);
    };
  }, [clear, editorRef, editorRowRef, enabled, iframeRef, refresh]);

  useEffect(() => () => {
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
  }, []);

  if (!geometry) return null;

  return (
    <svg
      className="html-connection-overlay"
      viewBox={`0 0 ${geometry.width} ${geometry.height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path className="html-connection-path" d={geometry.path} />
      <circle
        className="html-connection-dot"
        cx={geometry.editorDot.x}
        cy={geometry.editorDot.y}
        r="3.5"
      />
      <circle
        className="html-connection-dot"
        cx={geometry.previewDot.x}
        cy={geometry.previewDot.y}
        r="3.5"
      />
    </svg>
  );
}

function normalizedPreviewRect(value) {
  const keys = [
    "left", "top", "right", "bottom", "width", "height",
    "viewportWidth", "viewportHeight",
  ];
  if (!value || keys.some(key => !Number.isFinite(Number(value[key])))) {
    return null;
  }
  return Object.fromEntries(keys.map(key => [key, Number(value[key])]));
}

function sameGeometry(left, right) {
  if (left === right) return true;
  if (!left || !right) return false;
  return left.width === right.width
    && left.height === right.height
    && left.path === right.path;
}
