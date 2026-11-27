import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { installSplitPointerDrag } from '../split/splitPointerDrag.js';
import { DEFAULT_PREVIEW_WIDTH_RATIO, clampPreviewWidthRatio, previewRatioFromHandleClientX,
  previewResizeFlexStyles, readStoredPreviewWidthRatio, writeStoredPreviewWidthRatio } from '../jsonPreview/previewResize.js';
import { t, errorMessage } from '../../i18n/zh-Hans.js';
import { HTMLPreviewBoundary } from './HTMLPreviewBoundary.jsx';
import './htmlPreviewArea.css';

// Like the original App, the HTML tools load only when an HTML preview opens.
const HTMLPreviewFeature = lazy(() => import('./HTMLPreviewFeature.jsx'));
const initialRatio = () => { try { return readStoredPreviewWidthRatio(localStorage); } catch { return DEFAULT_PREVIEW_WIDTH_RATIO; } };

export function HTMLPreviewArea({ state, controller, split, children, busy = false }) {
  const row = useRef(null), editorGroup = useRef(null), stopDrag = useRef(null);
  const [ratio, setRatio] = useState(initialRatio), [dragging, setDragging] = useState(false);
  const enabled = state.enabled, styles = enabled ? previewResizeFlexStyles(ratio) : { editor: { flex: '1 1 0%' } };
  const splitController = split.controller ?? split;
  const changeRatio = value => {
    const next = clampPreviewWidthRatio(value); setRatio(next);
    try { writeStoredPreviewWidthRatio(localStorage, next); } catch { /* Keep current layout. */ }
  };
  useLayoutEffect(() => {
    splitController.primaryEditor.current?.layout?.(); splitController.secondaryEditor?.current?.layout?.();
  }, [splitController, ratio, enabled]);
  useEffect(() => () => stopDrag.current?.(), []);
  useEffect(() => { if (!enabled || busy) stopDrag.current?.(); }, [enabled, busy]);
  const startDrag = event => {
    if (!enabled || busy || event.button !== 0) return;
    event.preventDefault(); event.stopPropagation(); stopDrag.current?.(); setDragging(true);
    stopDrag.current = installSplitPointerDrag(event,
      clientX => changeRatio(previewRatioFromHandleClientX(clientX, row.current.getBoundingClientRect())),
      () => { stopDrag.current = null; setDragging(false); });
  };
  return <section ref={row} className={`html-preview-row${dragging ? ' is-html-resizing' : ''}`}>
    <div ref={editorGroup} className="html-preview-editor-group" style={styles.editor}>{children}</div>
    {enabled && <>
      <div className="html-preview-resize-handle" role="separator" tabIndex={busy ? -1 : 0} aria-orientation="vertical"
        aria-label={t('app.preview_resize')} title={t('app.preview_resize')} aria-valuemin={20} aria-valuemax={80}
        aria-valuenow={Math.round(ratio * 100)} aria-disabled={busy} onPointerDown={startDrag} onKeyDown={event => {
          if (busy || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
          const next = { ArrowLeft: ratio + .025, ArrowRight: ratio - .025, Home: .2, End: .8 }[event.key];
          if (next !== undefined) { event.preventDefault(); event.stopPropagation(); changeRatio(next); }
        }} />
      <aside className="html-preview-pane" style={styles.preview} aria-label={t('app.html_preview')} inert={busy || undefined}>
        <button type="button" className="html-preview-close" disabled={busy} title={t('app.hide_preview')}
          aria-label={t('app.hide_preview')} onClick={controller.close}><X size={14} /></button>
        <HTMLPreviewBoundary resetKey={state.documentId}>
          <Suspense fallback={null}>
            <HTMLPreviewFeature state={state} controller={controller} split={split}
              rowRef={row} editorElementRef={editorGroup} connectionEnabled={!dragging} />
          </Suspense>
        </HTMLPreviewBoundary>
        {state.error && <p className="html-preview-error" role="status">{errorMessage(state.error)}</p>}
      </aside>
    </>}
  </section>;
}
