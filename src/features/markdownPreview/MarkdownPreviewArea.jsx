import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Copy, Link, X } from 'lucide-react';
import { installSplitPointerDrag } from '../split/splitPointerDrag.js';
import { DEFAULT_PREVIEW_WIDTH_RATIO, clampPreviewWidthRatio, previewRatioFromHandleClientX,
  previewResizeFlexStyles, readStoredPreviewWidthRatio, writeStoredPreviewWidthRatio } from '../jsonPreview/previewResize.js';
import { MarkdownPreviewToc } from './MarkdownPreviewToc.jsx';
import { MarkdownPreviewMessages } from './MarkdownPreviewMessages.jsx';
import { MarkdownPreviewContextMenu } from './MarkdownPreviewContextMenu.jsx';
import { t } from '../../i18n/zh-Hans.js';
import './markdownRendered.css';
import './markdownPreview.css';

const initialRatio = () => { try { return readStoredPreviewWidthRatio(localStorage); } catch { return DEFAULT_PREVIEW_WIDTH_RATIO; } };
export const markdownPreviewFontSize = value => Number.isFinite(Number(value)) && value != null
  ? Math.min(48, Math.max(8, Number(value))) : 14;

export function MarkdownPreviewArea({ state, controller, children, busy = false, fontSize = 14 }) {
  const row = useRef(null), stopDrag = useRef(null);
  const [ratio, setRatio] = useState(initialRatio), [dragging, setDragging] = useState(false);
  const enabled = state.enabled, styles = enabled ? previewResizeFlexStyles(ratio) : { editor: { flex: '1 1 0%' } };
  const changeRatio = value => {
    const next = clampPreviewWidthRatio(value); setRatio(next);
    try { writeStoredPreviewWidthRatio(localStorage, next); } catch { /* Keep current layout. */ }
  };
  useLayoutEffect(() => {
    controller.attachLayout(row.current); controller.editor?.layout?.(); controller.split.secondaryEditor?.current?.layout?.(); controller.sync.refresh();
  }, [controller, ratio, enabled, fontSize]);
  useEffect(() => () => { stopDrag.current?.(); controller.attachLayout(null); }, [controller]);
  useEffect(() => { if (!enabled || busy) stopDrag.current?.(); }, [enabled, busy]);
  const startDrag = event => {
    if (!enabled || busy || event.button !== 0) return;
    event.preventDefault(); event.stopPropagation(); stopDrag.current?.(); setDragging(true);
    stopDrag.current = installSplitPointerDrag(event,
      clientX => changeRatio(previewRatioFromHandleClientX(clientX, row.current.getBoundingClientRect())),
      () => { stopDrag.current = null; setDragging(false); });
  };
  const geometry = state.connectionLine;
  return <section ref={row} className={`markdown-preview-row${dragging ? ' is-markdown-resizing' : ''}`}>
    <div className="markdown-preview-editor-group" style={styles.editor}>
      {children}
      {enabled && <button type="button" className={`markdown-preview-sync${state.syncEnabled ? ' is-active' : ''}`}
        disabled={busy} title={t(state.syncEnabled ? 'app.markdown_sync_disable' : 'app.markdown_sync_enable')}
        aria-label={t(state.syncEnabled ? 'app.markdown_sync_disable' : 'app.markdown_sync_enable')} aria-pressed={state.syncEnabled}
        onClick={() => controller.setSyncEnabled(!state.syncEnabled)}><Link size={16} /></button>}
    </div>
    {enabled && <>
      <div className="markdown-preview-resize-handle" role="separator" tabIndex={busy ? -1 : 0} aria-orientation="vertical"
        aria-label={t('app.preview_resize')} title={t('app.preview_resize')} aria-valuemin={20} aria-valuemax={80}
        aria-valuenow={Math.round(ratio * 100)} aria-disabled={busy} onPointerDown={startDrag} onKeyDown={event => {
          if (busy || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
          const next = { ArrowLeft: ratio + .025, ArrowRight: ratio - .025, Home: .2, End: .8 }[event.key];
          if (next !== undefined) { event.preventDefault(); event.stopPropagation(); changeRatio(next); }
        }} />
      <aside className="markdown-preview-pane" style={styles.preview} aria-label={t('app.markdown_preview')}>
        <button type="button" className={`markdown-preview-action markdown-copy-all-button${state.headings.length ? ' has-outline' : ''}`}
          title={t('app.markdown_copy_all')} aria-label={t('app.markdown_copy_all')} onClick={controller.copyAll}><Copy size={15} /></button>
        <MarkdownPreviewToc state={state} controller={controller} disabled={busy} />
        <button type="button" className="markdown-preview-action markdown-preview-close" disabled={busy}
          title={t('app.hide_preview')} aria-label={t('app.hide_preview')} onClick={controller.close}><X size={15} /></button>
        <div ref={controller.attachPreview} className="markdown-preview-content" data-markdown-preview data-preview-kind="markdown"
          tabIndex={0} aria-busy={state.rendering} style={{ fontSize: `${markdownPreviewFontSize(fontSize)}px` }}
          onClick={controller.handleClick} onContextMenu={controller.handleContextMenu} />
        <MarkdownPreviewMessages state={state} controller={controller} disabled={busy} />
        <MarkdownPreviewContextMenu state={state} controller={controller} />
      </aside>
      {geometry && <svg className="markdown-preview-connection" aria-hidden="true" width={geometry.width} height={geometry.height}
        viewBox={`0 0 ${geometry.width} ${geometry.height}`}>
        <path d={geometry.path} /><circle cx={geometry.editorDot.x} cy={geometry.editorDot.y} r="3" />
        <circle cx={geometry.previewDot.x} cy={geometry.previewDot.y} r="3" />
      </svg>}
    </>}
  </section>;
}
