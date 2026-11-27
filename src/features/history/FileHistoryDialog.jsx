import { useEffect, useRef, useState } from 'react';
import { History, FileText, X, Trash2 } from 'lucide-react';
import { useFileHistory } from './useFileHistory.js';
import { t } from '../../i18n/zh-Hans.js';

export function snapshotDate(info) {
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium' }).format(info.createdAtMillis);
}

export function FileHistoryDialog({ session, target, finish }) {
  const ref = useRef(null);
  const history = useFileHistory(session, target);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const selected = history.items.find((item) => item.id === history.selected);
  const unavailable = history.loading || history.reading || history.deleting || !history.preview || confirmDelete;
  useEffect(() => { ref.current.showModal(); ref.current.querySelector('[data-default-focus]').focus(); }, []);
  const choose = (action) => finish({ action, snapshotId: history.selected });
  const moveSelection = (event, index) => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? history.items.length - 1
      : Math.max(0, Math.min(history.items.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
    history.select(history.items[next].id);
    event.currentTarget.parentElement.children[next].focus();
  };
  return <dialog ref={ref} className="app-dialog file-history-dialog" aria-labelledby="history-title"
    onCancel={(event) => { event.preventDefault(); if (confirmDelete) setConfirmDelete(false); else finish('cancel'); }}>
    <div className="dialog-heading"><div className="history-heading"><History size={20} />
      <div><h2 id="history-title">{t('app.file_history_title', { name: target.name })}</h2>
        <span>{t('app.snapshot_count', { count: history.items.length })}</span></div></div>
      <button data-default-focus onClick={() => finish('cancel')} aria-label={t('app.dismiss_dialog')}><X size={16} /></button>
    </div>
    {history.error && <p role="alert" className="history-error">{history.error}</p>}
    {history.loading ? <p role="status" className="history-empty">{t('app.loading_history')}</p>
      : history.items.length === 0 ? <p className="history-empty">{t('app.no_snapshots')}</p> : <>
        <div className="history-content"><div className="history-list" role="listbox" aria-label={t('app.history_versions')}>
          {history.items.map((item, index) => <button key={item.id} role="option" aria-selected={item.id === history.selected}
            tabIndex={item.id === history.selected ? 0 : -1} onKeyDown={(event) => moveSelection(event, index)}
            disabled={history.deleting || confirmDelete} onClick={() => history.select(item.id)}>
            <FileText size={14} /><span>{snapshotDate(item)}<small>{t('app.snapshot_size', { count: item.bytes })}</small></span>
          </button>)}
        </div><div className="history-preview"><div className="history-preview-heading">{t('app.history_preview')}
          {history.preview?.truncated && <span>{t('app.history_preview_limit')}</span>}</div>
          {history.reading ? <p role="status">{t('app.loading_snapshot')}</p>
            : history.preview && <pre tabIndex={0} aria-label={t('app.history_preview')}>{history.preview.text.replace(/\r\n|\r/g, '\n') || t('app.empty_snapshot')}</pre>}
        </div></div>
        {confirmDelete && <div className="history-delete-confirm" role="alert">
          <p>{t('app.delete_snapshot_confirmation', { date: selected ? snapshotDate(selected) : '' })}</p>
          <button onClick={() => setConfirmDelete(false)} disabled={history.deleting}>{t('app.cancel')}</button>
          <button className="discard-button" disabled={history.deleting} onClick={async () => { await history.remove(); setConfirmDelete(false); }}>
            {t(history.deleting ? 'app.deleting_snapshot' : 'app.confirm_delete_snapshot')}</button>
        </div>}
        <div className="history-footer"><button className="history-delete-button" disabled={unavailable}
          onClick={() => setConfirmDelete(true)} aria-label={t('app.delete_snapshot')} title={t('app.delete_snapshot')}><Trash2 size={14} /></button>
          <span title={target.path}>{selected ? t('app.snapshot_from', { date: snapshotDate(selected) }) : ''}</span>
          <button disabled={unavailable} onClick={() => choose('compare')}>{t('app.compare_with_current')}</button>
          <button className="primary-button" disabled={unavailable} onClick={() => choose('restore')}>{t('app.restore_snapshot')}</button>
        </div>
      </>}
  </dialog>;
}
