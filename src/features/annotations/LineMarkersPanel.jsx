import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { getLocale } from '../../i18n/localeStore.js';
import { LINE_MARKER_STYLES } from './lineMarkerStyles.js';
import { MarkerFilterScroller } from './MarkerFilterScroller.jsx';
import { useDialogDrag } from '../dialogs/useDialogDrag.js';
import { AnnotationPanelNotice } from './AnnotationPanelNotice.jsx';
import './annotations.css';

export function LineMarkersPanel({ items = [], styleId = null, selectedId, loading, opening, error, warning, saving, onRetry, onSelect, onOpen, onFilter, onClose }) {
  const ref = useRef(null), list = useRef(null);
  const drag = useDialogDrag(ref);
  const visible = LINE_MARKER_STYLES.flatMap((style) => items.filter((item) => item.styleId === style.id
    && (!styleId || item.styleId === styleId)));
  const number = (value) => value.toLocaleString(getLocale());
  useEffect(() => { ref.current.showModal(); list.current?.focus(); }, []);
  useEffect(() => {
    const container = list.current, row = container?.querySelector('[aria-selected="true"]');
    if (!row) return;
    const viewport = container.getBoundingClientRect(), bounds = row.getBoundingClientRect();
    if (bounds.top < viewport.top) container.scrollTop += bounds.top - viewport.top;
    else if (bounds.bottom > viewport.bottom) container.scrollTop += bounds.bottom - viewport.bottom;
  }, [selectedId]);
  const ball = (style) => <span className="annotation-marker-ball" aria-hidden="true"
    style={{ '--marker-color': style.hex, '--marker-dark': style.darkHex }} />;
  return <dialog className="app-dialog annotation-panel line-markers-panel" ref={ref}
    aria-labelledby="line-markers-title" onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <div className="annotation-panel-heading" {...drag}><h2 id="line-markers-title">{ball(LINE_MARKER_STYLES[0])}
      {t('app.line_markers')}<span className="annotation-count">{number(visible.length)}</span>
    </h2><span className="annotation-open-hint">{t('app.bookmarks_open_hint')}</span>
    <button onClick={onClose} aria-label={t('app.dismiss_dialog')}><X size={14} /></button></div>
    <MarkerFilterScroller><div role="group" aria-label={t('app.line_markers')} className="annotation-filter-buttons">
      <button aria-pressed={!styleId} onClick={() => onFilter?.(null)}>
        {t('app.line_markers_all')}<span>{number(items.length)}</span></button>
      {LINE_MARKER_STYLES.map((style) => {
        const count = items.filter((item) => item.styleId === style.id).length;
        return <button key={style.id} disabled={!count && styleId !== style.id} aria-pressed={styleId === style.id}
          onClick={() => onFilter?.(style.id)}>{ball(style)}{t(style.nameKey)}<span>{number(count)}</span></button>;
      })}
    </div></MarkerFilterScroller>
    <AnnotationPanelNotice loading={loading} opening={opening} error={error} warning={warning} saving={saving} onRetry={onRetry} />
    <div className="annotation-panel-list" ref={list} tabIndex={0} role="listbox" aria-label={t('app.line_markers')}
      aria-activedescendant={selectedId ? `marker-row-${encodeURIComponent(selectedId)}` : undefined}
      onKeyDown={(event) => {
        if (!visible.length) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault(); const index = Math.max(0, visible.findIndex((item) => item.id === selectedId));
          onSelect?.(visible[(index + (event.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length].id);
        }
        if (event.key === 'Enter') { event.preventDefault(); if (!opening) onOpen?.(visible.find((item) => item.id === selectedId) ?? visible[0]); }
      }}>
      {visible.length ? LINE_MARKER_STYLES.map((style) => {
        const rows = visible.filter((item) => item.styleId === style.id);
        return rows.length ? <div className="annotation-marker-group" key={style.id} role="group" aria-label={t(style.nameKey)}>
          <div className="annotation-group-heading">{ball(style)}{t(style.nameKey)}<span>{number(rows.length)}</span></div>
          {rows.map((item) => <div key={item.id} id={`marker-row-${encodeURIComponent(item.id)}`}
            className="annotation-row" role="option" aria-selected={selectedId === item.id}
            onClick={() => onSelect?.(item.id)} onDoubleClick={() => { if (!opening) onOpen?.(item); }}>
            {ball(style)}<span className="annotation-line" style={{ background: `${style.hex}d9` }}>{number(item.line)}</span>
            <span className="annotation-preview" title={item.previewText}>{item.previewText || t('app.annotation_empty_line')}</span>
            {item.scope === 'workspace' && <span className="annotation-file" title={item.path}>{item.name}</span>}
          </div>)}
        </div> : null;
      }) : <div className="annotation-empty">{t('app.line_markers_empty')}</div>}
    </div>
    <div className="annotation-panel-footer">{t('app.line_markers_hint')}</div>
  </dialog>;
}
