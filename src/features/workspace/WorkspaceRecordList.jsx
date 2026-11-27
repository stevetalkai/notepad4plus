import { useRef } from 'react';
import { Clock3, Star } from 'lucide-react';
import { t, errorMessage } from '../../i18n/zh-Hans.js';

export function WorkspaceRecordList({ records = { recent: [], favorites: [] }, warning, onOpen, onClear, onDismiss, busy = false }) {
  const menu = useRef(null);
  return <div ref={menu} className="workspace-record-list" role="menu" aria-label={t('app.workspace_favorites_and_recents')}
    onKeyDown={(event) => {
      if (event.key === 'Escape' && onDismiss) {
        event.preventDefault(); event.stopPropagation();
        onDismiss();
        menu.current.closest('details')?.querySelector('summary')?.focus();
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const items = [...menu.current.querySelectorAll('button:not(:disabled)')];
      if (!items.length) return;
      event.preventDefault(); event.stopPropagation();
      const current = items.indexOf(document.activeElement);
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
        : event.key === 'ArrowDown' ? (current + 1) % items.length : (current - 1 + items.length) % items.length;
      items[index].focus();
    }}>
    {warning && <p className="menu-hint workspace-record-warning" role="alert" title={errorMessage(warning)}>
      {t('app.workspace_records_warning')}</p>}
    {['favorites', 'recent'].map((group) => {
      const Icon = group === 'favorites' ? Star : Clock3;
      const items = records[group];
      if (!items.length && group === 'favorites') return null;
      return <section key={group} role="group" aria-label={t(`app.workspace_${group === 'favorites' ? 'favorites' : 'recent_workspaces'}`)}>
        <p className="menu-section">{t(`app.workspace_${group === 'favorites' ? 'favorites' : 'recent_workspaces'}`)}</p>
        {!items.length && <p className="menu-hint">{t('app.no_recent_workspaces')}</p>}
        {items.map((record) => <button type="button" key={record.id} role="menuitem" title={record.path} disabled={busy}
          onClick={() => onOpen(record.id)}>
          <Icon size={12} fill={group === 'favorites' ? 'currentColor' : 'none'} aria-hidden="true" />
          <span><strong>{record.name}</strong><small>{record.path}</small></span>
        </button>)}
      </section>;
    })}
    {records.recent.length > 0 && <button type="button" role="menuitem" className="workspace-clear-recents" disabled={busy}
      onClick={onClear}>{t('app.workspace_clear_recents')}</button>}
  </div>;
}
