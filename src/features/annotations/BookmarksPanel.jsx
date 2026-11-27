import { useEffect, useRef } from 'react';
import { Bookmark, X } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { getLocale } from '../../i18n/localeStore.js';
import { PackIcon } from '../icons/PackIcon.jsx';
import { useDialogDrag } from '../dialogs/useDialogDrag.js';
import { AnnotationPanelNotice } from './AnnotationPanelNotice.jsx';
import './annotations.css';

export function BookmarksPanel({ items = [], scope = 'file', availableScopes = ['file'], selectedId, loading, opening, error, warning, saving, onRetry,
  onSelect, onOpen, onScopeChange, onToggleCurrent, onClear, onClose }) {
  const ref = useRef(null);
  const list = useRef(null);
  const drag = useDialogDrag(ref);
  useEffect(() => { ref.current.showModal(); list.current?.focus(); }, []);
  useEffect(() => {
    const container = list.current, row = container?.querySelector('[aria-selected="true"]');
    if (!row) return;
    const viewport = container.getBoundingClientRect(), bounds = row.getBoundingClientRect();
    if (bounds.top < viewport.top) container.scrollTop += bounds.top - viewport.top;
    else if (bounds.bottom > viewport.bottom) container.scrollTop += bounds.bottom - viewport.bottom;
  }, [selectedId]);
  const move = (direction) => {
    if (!items.length) return;
    const index = items.findIndex((item) => item.id === selectedId);
    onSelect?.(items[(Math.max(index, 0) + direction + items.length) % items.length].id);
  };
  const openSelected = () => { const item = items.find((entry) => entry.id === selectedId) ?? items[0]; if (item && !opening) onOpen?.(item); };
  return <dialog className="app-dialog annotation-panel bookmarks-panel" ref={ref}
    aria-labelledby="bookmarks-title" onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <div className="annotation-panel-heading" {...drag}><h2 id="bookmarks-title">
      <PackIcon iconKey="bookmarks" Fallback={Bookmark} size={12} />{t('app.bookmarks')}
      <span className="annotation-count">{items.length.toLocaleString(getLocale())}</span>
    </h2><span className="annotation-open-hint">{t('app.bookmarks_open_hint')}</span>
    <button onClick={onClose} aria-label={t('app.dismiss_dialog')}><X size={14} /></button></div>
    <div className="annotation-panel-tools">
      {availableScopes.length > 1 && <div className="annotation-scope" role="group" aria-label={t('app.bookmark_scope')}>
        {availableScopes.map((value) => <button key={value} aria-pressed={scope === value} disabled={opening}
          onClick={() => onScopeChange?.(value)}>{t(`app.bookmarks_scope_${value}`)}</button>)}
      </div>}
      <button onClick={onToggleCurrent} disabled={opening}>{t('app.toggle_bookmark')}</button>
      <button onClick={onClear} disabled={!items.length || loading || opening}
        title={t('app.clear_bookmarks_scope_help')}>{t('app.clear_bookmarks')}</button>
    </div>
    <AnnotationPanelNotice loading={loading} opening={opening} error={error} warning={warning} saving={saving} onRetry={onRetry} />
    <div className="annotation-panel-list" ref={list} tabIndex={0} role="listbox"
      aria-label={t('app.bookmarks')} aria-activedescendant={selectedId ? `bookmark-row-${encodeURIComponent(selectedId)}` : undefined}
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); move(event.key === 'ArrowDown' ? 1 : -1); }
        if (event.key === 'Enter') { event.preventDefault(); openSelected(); }
      }}>
      {items.length ? items.map((item) => <div key={item.id} id={`bookmark-row-${encodeURIComponent(item.id)}`}
        className="annotation-row" role="option" aria-selected={selectedId === item.id}
        onClick={() => onSelect?.(item.id)} onDoubleClick={() => { if (!opening) onOpen?.(item); }}>
        <span className="annotation-line">{item.line.toLocaleString(getLocale())}</span>
        <span className="annotation-preview" title={item.previewText}>{item.previewText || t('app.annotation_empty_line')}</span>
        {scope === 'workspace' && <span className="annotation-file" title={item.path}>{item.name}</span>}
      </div>) : <div className="annotation-empty">{t(scope === 'workspace' ? 'app.bookmarks_no_workspace' : 'app.bookmarks_empty')}</div>}
    </div>
    <div className="annotation-panel-footer">{t('app.bookmarks_hint')}</div>
  </dialog>;
}
