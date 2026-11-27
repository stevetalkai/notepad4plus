import { AlertTriangle } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';

export function DiskChangeBanner({ document, onAction, busy }) {
  const warning = document?.external;
  if (!warning) return null;
  const missing = warning.kind === 'missing';
  return <div className="disk-change-banner" role="alert">
    <AlertTriangle size={15} aria-hidden="true" />
    <span title={warning.detail ?? ''}>{t(`app.disk_${warning.kind}`)}</span>
    {!missing && <button disabled={busy} onClick={() => onAction('compare-disk', document.id)}>{t('app.compare_disk')}</button>}
    {!missing && <button className="reload-button" disabled={busy} onClick={() => onAction('reload-disk', document.id)}>{t('app.reload_disk')}</button>}
    {missing && <button className="reload-button" disabled={busy} onClick={() => onAction('save-as', document.id)}>{t('app.save_as')}</button>}
    <button disabled={busy} onClick={() => onAction('ignore-disk', document.id)}>{t('app.ignore_disk')}</button>
  </div>;
}
