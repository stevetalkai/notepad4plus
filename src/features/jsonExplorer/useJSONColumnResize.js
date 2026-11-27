import { useCallback, useEffect, useRef, useState } from 'react';

export const JSON_COLUMN_DEFAULT_WIDTH = 230, JSON_VALUE_PREVIEW_DEFAULT_WIDTH = 280;
export const JSON_COLUMN_MIN_WIDTH = 150, JSON_COLUMN_MAX_WIDTH = 640, JSON_COLUMN_KEYBOARD_STEP = 24;
export function clampJSONColumnWidth(width) {
  return Number.isFinite(Number(width)) ? Math.max(JSON_COLUMN_MIN_WIDTH, Math.min(JSON_COLUMN_MAX_WIDTH, Math.round(Number(width))))
    : JSON_COLUMN_DEFAULT_WIDTH;
}

export function useJSONColumnResize() {
  const [widths, setWidths] = useState({}), [activeColumnKey, setActiveColumnKey] = useState('');
  const cleanup = useRef(null);
  const setColumnWidth = useCallback((key, width) => setWidths(previous => ({ ...previous, [key]: clampJSONColumnWidth(width) })), []);
  const resetColumnWidth = useCallback(key => setWidths(previous => {
    if (!(key in previous)) return previous;
    const next = { ...previous }; delete next[key]; return next;
  }), []);
  const beginColumnResize = useCallback((event, key, width) => {
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation(); cleanup.current?.();
    const start = event.clientX, page = globalThis.document.documentElement;
    const finish = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish); window.removeEventListener('blur', finish);
      page.classList.remove('is-json-column-resizing'); setActiveColumnKey(''); cleanup.current = null;
    };
    const move = next => { next.preventDefault(); setColumnWidth(key, width + next.clientX - start); };
    setActiveColumnKey(key); page.classList.add('is-json-column-resizing');
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish); window.addEventListener('blur', finish); cleanup.current = finish;
  }, [setColumnWidth]);
  useEffect(() => () => cleanup.current?.(), []);
  return { activeColumnKey, setColumnWidth, resetColumnWidth, beginColumnResize,
    widthFor: (key, fallback = JSON_COLUMN_DEFAULT_WIDTH) => widths[key] ?? fallback };
}
