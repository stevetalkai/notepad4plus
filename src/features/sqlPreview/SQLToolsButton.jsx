import { useEffect, useRef, useState } from 'react';
import { SlidersHorizontal, Table2 } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import './sqlToolsButton.css';

// Original SQLAssistantToolbarButton: a round button over the SQL editor. The
// menu lists the items extensions add (`sqlToolItems: [{ id, Icon, label() }]`,
// selecting one runs the window action id), then the table preview switch.
export function SQLToolsButton({ enabled, onChange, disabled, items = [] }) {
  const [open, setOpen] = useState(false), root = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const outside = event => { if (!root.current?.contains(event.target)) setOpen(false); };
    const escape = event => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', escape, true);
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', escape, true); };
  }, [open]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  return <div ref={root} className="sql-tools">
    <button type="button" className="sql-tools-button" disabled={disabled} aria-haspopup="menu" aria-expanded={open}
      title={t('app.sql_preview_menu_title')} aria-label={t('app.sql_preview_menu_title')} onClick={() => setOpen(value => !value)}>
      <SlidersHorizontal size={15} strokeWidth={1.8} />
    </button>
    {open && <div className="sql-tools-menu" role="menu">
      {items.map(({ id, label, Icon, onSelect }) => <button key={id} type="button" role="menuitem" className="sql-tools-item"
        onClick={() => { setOpen(false); onSelect(); }}>{Icon && <Icon size={14} aria-hidden="true" />}<span>{label}</span></button>)}
      {items.length > 0 && <hr />}
      <label className="sql-tools-switch" role="menuitemcheckbox" aria-checked={enabled}>
        <Table2 size={14} aria-hidden="true" /><span>{t('app.sql_preview_table_preview')}</span>
        <input type="checkbox" checked={enabled} onChange={event => onChange(event.target.checked)} />
        <span className="sql-tools-toggle" aria-hidden="true" />
      </label>
    </div>}
  </div>;
}
