import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { installSplitPointerDrag } from '../split/splitPointerDrag.js';
import { DEFAULT_PREVIEW_WIDTH_RATIO, clampPreviewWidthRatio, previewRatioFromHandleClientX,
  previewResizeFlexStyles, readStoredPreviewWidthRatio, writeStoredPreviewWidthRatio } from '../jsonPreview/previewResize.js';
import { t } from '../../i18n/zh-Hans.js';
import { documentImageURL } from './imagePreviewTarget.js';
import './imagePreview.css';

const initialRatio = () => { try { return readStoredPreviewWidthRatio(localStorage); } catch { return DEFAULT_PREVIEW_WIDTH_RATIO; } };

// SVG previews its current text through a blob URL; <img> never runs its scripts.
function useSVGURL(model) {
  const [url, setURL] = useState(null);
  useEffect(() => {
    if (!model) { setURL(null); return undefined; }
    let current = null, timer;
    const update = () => {
      const next = URL.createObjectURL(new Blob([model.getValue()], { type: 'image/svg+xml' }));
      setURL(next); if (current) URL.revokeObjectURL(current); current = next;
    };
    update();
    const listener = model.onDidChangeContent?.(() => { clearTimeout(timer); timer = setTimeout(update, 250); });
    return () => { clearTimeout(timer); listener?.dispose?.(); if (current) URL.revokeObjectURL(current); };
  }, [model]);
  return url;
}

export function ImagePreviewArea({ entry, documentId, visible, viewOnly, split, busy = false, onClose, children }) {
  const row = useRef(null), stopDrag = useRef(null);
  const [ratio, setRatio] = useState(initialRatio), [dragging, setDragging] = useState(false), [failed, setFailed] = useState(false);
  const svgURL = useSVGURL(visible && !viewOnly ? entry?.buffer : null);
  const source = !visible ? null : viewOnly ? documentImageURL(documentId, entry?.metadata?.version) : svgURL;
  const side = visible && !viewOnly, styles = side ? previewResizeFlexStyles(ratio) : { editor: { flex: '1 1 0%' } };
  const splitController = split.controller ?? split;
  useEffect(() => setFailed(false), [source]);
  useLayoutEffect(() => {
    splitController.primaryEditor.current?.layout?.(); splitController.secondaryEditor?.current?.layout?.();
  }, [splitController, ratio, visible, viewOnly]);
  useEffect(() => () => stopDrag.current?.(), []);
  const changeRatio = value => {
    const next = clampPreviewWidthRatio(value); setRatio(next);
    try { writeStoredPreviewWidthRatio(localStorage, next); } catch { /* Keep current layout. */ }
  };
  const startDrag = event => {
    if (!side || busy || event.button !== 0) return;
    event.preventDefault(); event.stopPropagation(); stopDrag.current?.(); setDragging(true);
    stopDrag.current = installSplitPointerDrag(event,
      clientX => changeRatio(previewRatioFromHandleClientX(clientX, row.current.getBoundingClientRect())),
      () => { stopDrag.current = null; setDragging(false); });
  };
  const preview = visible && <aside className="image-preview-pane" style={side ? styles.preview : { flex: '1 1 0%' }} aria-label={t('app.image_preview')}>
    {side && <button type="button" className="image-preview-close" disabled={busy} title={t('app.hide_preview')}
      aria-label={t('app.hide_preview')} onClick={onClose}><X size={14} /></button>}
    {source && !failed ? <img src={source} alt={entry?.metadata?.name ?? ''} onError={() => setFailed(true)} />
      : <div className="image-preview-empty">{t('app.image_preview_unavailable')}</div>}
  </aside>;
  return <section ref={row} className={`image-preview-row${dragging ? ' is-image-resizing' : ''}`}>
    <div className="image-preview-editor-group" style={styles.editor} hidden={visible && viewOnly}>{children}</div>
    {side && <div className="image-preview-resize-handle" role="separator" tabIndex={busy ? -1 : 0} aria-orientation="vertical"
      aria-label={t('app.preview_resize')} title={t('app.preview_resize')} aria-valuemin={20} aria-valuemax={80}
      aria-valuenow={Math.round(ratio * 100)} onPointerDown={startDrag} onKeyDown={event => {
        if (busy || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
        const next = { ArrowLeft: ratio + .025, ArrowRight: ratio - .025, Home: .2, End: .8 }[event.key];
        if (next !== undefined) { event.preventDefault(); event.stopPropagation(); changeRatio(next); }
      }} />}
    {preview}
  </section>;
}
