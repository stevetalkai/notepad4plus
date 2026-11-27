import { useEffect, useRef, useState } from 'react';
import { Stamp, X } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import './exportDialogs.css';

// Fixed main ExportWatermarkNotice: continue or cancel, with a "don't remind me
// again" checkbox that only applies when continuing. (The original's "learn
// about Pro" returns once the paid edition can be bought.)
export function ExportWatermarkDialog({ finish }) {
  const ref = useRef(null);
  const [hide, setHide] = useState(false);
  useEffect(() => {
    ref.current.showModal();
    ref.current.querySelector('[data-default-focus]')?.focus();
  }, []);
  return <dialog className="app-dialog export-watermark-dialog" ref={ref} aria-labelledby="export-watermark-title"
    onCancel={(event) => { event.preventDefault(); finish('cancel'); }}>
    <div className="dialog-heading">
      <h2 id="export-watermark-title"><Stamp size={18} />{t('app.export_watermark.notice_title')}</h2>
      <button onClick={() => finish('cancel')} aria-label={t('app.dismiss_dialog')}><X size={16} /></button>
    </div>
    <p className="export-watermark-message">{t('app.export_watermark.notice_message')}</p>
    <div className="export-watermark-sample" aria-hidden="true"><span>{t('app.export_watermark.text')}</span></div>
    <label className="export-watermark-remember">
      <input type="checkbox" checked={hide} onChange={(event) => setHide(event.target.checked)} />
      {t('app.export_watermark.do_not_remind')}
    </label>
    <div className="dialog-actions">
      <button onClick={() => finish('cancel')}>{t('app.cancel')}</button>
      <button className="primary-button" data-default-focus onClick={() => finish(hide ? 'continue-hide' : 'continue')}>
        {t('app.export_watermark.continue')}</button>
    </div>
  </dialog>;
}
