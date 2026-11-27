import { useEffect, useRef, useState } from 'react';
import { History, Copy, Trash2 } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { STATUS_HISTORY_LIMIT } from './StatusMessageHistoryStore.js';
import './statusHistory.css';

export function StatusHistoryButton({ history, platform, fallback, onError = () => {} }) {
  const [open, setOpen] = useState(false), root = useRef(null);
  useEffect(() => {
    if (!open) return;
    const outside = event => { if (!root.current?.contains(event.target)) setOpen(false); };
    const escape = event => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); root.current?.querySelector('button')?.focus(); } };
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape, true);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape, true); };
  }, [open]);
  const copy = text => { void platform.writeClipboardText({ text }).catch(onError); };
  return <div className="status-message-history" ref={root}>
    <button className="status-message-trigger" title={t('app.status_history.open_help')} aria-label={t('app.status_history.open_help')}
      aria-expanded={open} onClick={() => setOpen(value => !value)}><span title={history.lastMessage ?? fallback}>{history.lastMessage ?? fallback}</span><History size={12} /></button>
    {open && <div className="status-history-popover" role="dialog" aria-label={t('app.status_history.title')}>
      <header><strong>{t('app.status_history.title')}</strong>
        <button disabled={!history.entries.length} title={t('app.copy')} aria-label={t('app.copy')}
          onClick={() => copy(history.entries.map(item => `${new Date(item.time).toLocaleTimeString()} ${item.text}`).join('\n'))}><Copy size={14} /></button>
        <button disabled={!history.entries.length} title={t('app.clear_history')} aria-label={t('app.clear_history')} onClick={history.store.clear}><Trash2 size={14} /></button>
      </header>
      <div className="status-history-list">{history.entries.length ? history.entries.map(item => <article key={item.id}>
        <time dateTime={new Date(item.time).toISOString()}>{new Date(item.time).toLocaleTimeString()}</time><p>{item.text}</p>
        <button title={t('app.copy')} aria-label={t('app.copy')} onClick={() => copy(item.text)}><Copy size={12} /></button>
      </article>) : <p>{t('app.status_history.empty')}</p>}</div>
      <small>{t('app.status_history.limit_hint', { count: STATUS_HISTORY_LIMIT })}</small>
    </div>}
  </div>;
}
