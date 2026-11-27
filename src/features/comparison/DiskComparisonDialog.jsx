import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { ComparisonEditor } from './ComparisonEditor.jsx';
import { t } from '../../i18n/zh-Hans.js';

export function DiskComparisonDialog({ preview, finish, theme, themePackId, clipboardPlatform }) {
  const ref = useRef(null);
  useEffect(() => { ref.current.showModal(); ref.current.querySelector('[data-default-focus]').focus(); }, []);
  return <dialog ref={ref} className="app-dialog comparison-dialog" aria-labelledby="comparison-title"
    onCancel={(event) => { event.preventDefault(); finish('cancel'); }}>
    <div className="dialog-heading"><h2 id="comparison-title">{t('app.disk_comparison_title', { name: preview.name })}</h2>
      <button onClick={() => finish('cancel')} aria-label={t('app.dismiss_dialog')}><X size={16} /></button>
    </div>
    <p>{t('app.disk_comparison_detail')}</p>
    <div className="comparison-labels"><span>{t('app.disk_content')}</span><span>{t('app.current_content')}</span></div>
    <ComparisonEditor original={preview.document.text} modified={preview.currentText} name={preview.name} theme={theme} themePackId={themePackId} clipboardPlatform={clipboardPlatform} />
    <div className="dialog-actions"><button data-default-focus onClick={() => finish('cancel')}>{t('app.cancel')}</button>
      <button className="primary-button" onClick={() => finish('reload')}>{t('app.reload_disk')}</button>
    </div>
  </dialog>;
}
