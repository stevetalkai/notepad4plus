import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { ComparisonEditor } from '../comparison/ComparisonEditor.jsx';
import { snapshotDate } from './FileHistoryDialog.jsx';
import { t } from '../../i18n/zh-Hans.js';

export function HistoryComparisonDialog({ preview, finish, theme, themePackId, clipboardPlatform }) {
  const ref = useRef(null);
  const originalLabel = t('app.snapshot_from', { date: snapshotDate(preview.snapshot.info) });
  useEffect(() => { ref.current.showModal(); ref.current.querySelector('[data-default-focus]').focus(); }, []);
  return <dialog ref={ref} className="app-dialog comparison-dialog" aria-labelledby="history-comparison-title"
    onCancel={(event) => { event.preventDefault(); finish('cancel'); }}>
    <div className="dialog-heading"><h2 id="history-comparison-title">{t('app.history_comparison_title', { name: preview.name })}</h2>
      <button onClick={() => finish('cancel')} aria-label={t('app.dismiss_dialog')}><X size={16} /></button></div>
    <p>{t('app.history_comparison_detail')}</p>
    <div className="comparison-labels"><span>{originalLabel}</span><span>{t('app.current_content')}</span></div>
    <ComparisonEditor original={preview.snapshot.text} modified={preview.currentText} name={preview.name} theme={theme} themePackId={themePackId} originalLabel={originalLabel} clipboardPlatform={clipboardPlatform} />
    <div className="dialog-actions"><button data-default-focus onClick={() => finish('cancel')}>{t('app.cancel')}</button>
      <button className="primary-button" onClick={() => finish('restore')}>{t('app.restore_snapshot')}</button></div>
  </dialog>;
}
