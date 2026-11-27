import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useJSONExplorer } from '../jsonExplorer/useJSONExplorer.js';
import { useYAMLExplorer } from '../yamlExplorer/useYAMLExplorer.js';
import { YAMLColumnExplorer } from '../yamlExplorer/YAMLColumnExplorer.jsx';
import { JSONColumnExplorer } from '../jsonExplorer/JSONColumnExplorer.jsx';
import { installSplitPointerDrag } from '../split/splitPointerDrag.js';
import { t } from '../../i18n/zh-Hans.js';
import { DEFAULT_PREVIEW_WIDTH_RATIO, clampPreviewWidthRatio, previewRatioFromHandleClientX,
  previewResizeFlexStyles, readStoredPreviewWidthRatio, writeStoredPreviewWidthRatio } from '../jsonPreview/previewResize.js';
import '../../styles/jsonPreview.css';

function initialRatio() {
  try { return readStoredPreviewWidthRatio(globalThis.localStorage); } catch { return DEFAULT_PREVIEW_WIDTH_RATIO; }
}

export function StructuredPreviewArea({ session, split, enabled, kind, busy, onClose, children }) {
  const row = useRef(null), stopDrag = useRef(null);
  const [ratio, setRatio] = useState(initialRatio), [dragging, setDragging] = useState(false);
  const json = useJSONExplorer({ session, split, enabled: enabled && kind === 'json' });
  const yaml = useYAMLExplorer({ session, split, enabled: enabled && kind === 'yaml' });
  const styles = enabled ? previewResizeFlexStyles(ratio) : { editor: { flex: '1 1 0%' } };
  const changeRatio = next => {
    next = clampPreviewWidthRatio(next); setRatio(next);
    try { writeStoredPreviewWidthRatio(globalThis.localStorage, next); } catch { /* Keep the current layout. */ }
  };
  useLayoutEffect(() => {
    split.primaryEditor.current?.layout(); split.secondaryEditor.current?.layout();
  }, [ratio, enabled, split.primaryEditor, split.secondaryEditor]);
  useEffect(() => () => stopDrag.current?.(), []);
  useEffect(() => { if (!enabled || busy) stopDrag.current?.(); }, [enabled, busy]);
  const startDrag = event => {
    if (!enabled || busy || event.button !== 0) return;
    event.preventDefault(); event.stopPropagation(); stopDrag.current?.(); setDragging(true);
    const node = row.current;
    stopDrag.current = installSplitPointerDrag(event,
      clientX => changeRatio(previewRatioFromHandleClientX(clientX, node.getBoundingClientRect())),
      () => { stopDrag.current = null; setDragging(false); });
  };
  return <section ref={row} className={`json-preview-row${dragging ? ' is-preview-resizing' : ''}`}>
    <div className="json-preview-editor-group" style={styles.editor}>{children}</div>
    {enabled && <><div className="json-preview-resize-handle" role="separator" aria-orientation="vertical"
      aria-label={t('app.preview_resize')} title={t('app.preview_resize')} aria-valuemin={20} aria-valuemax={80}
      aria-valuenow={Math.round(ratio * 100)} aria-disabled={!!busy} tabIndex={busy ? -1 : 0}
      onPointerDown={startDrag} onKeyDown={event => {
        if (busy || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
        const next = { ArrowLeft: ratio + .025, ArrowRight: ratio - .025, Home: .2, End: .8 }[event.key];
        if (next !== undefined) { event.preventDefault(); event.stopPropagation(); changeRatio(next); }
      }} />
      <aside className="json-preview-pane" aria-label={t(kind === 'yaml' ? 'app.yaml_structure' : 'app.json_structure')} style={styles.preview}>
        <button type="button" className="json-preview-close" disabled={busy} aria-label={t('app.hide_preview')}
          title={t('app.hide_preview')} onClick={onClose}><X size={14} /></button>
        {kind === 'yaml' ? <YAMLColumnExplorer state={yaml} actions={yaml.controller} disabled={busy} />
          : <JSONColumnExplorer state={json} actions={json.controller} disabled={busy} />}
      </aside></>}
  </section>;
}
