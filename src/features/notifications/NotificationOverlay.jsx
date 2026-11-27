import { useEffect, useState } from 'react';
import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import './notifications.css';

export function NotificationOverlay({ item, onDismiss }) {
  // Only the visual exit is retained here. Queue ownership and dismissal identity
  // remain in the store, so clicking an exiting bubble cannot close a newer item.
  const [visual, setVisual] = useState(item ? { item, leaving: false } : null);
  useEffect(() => {
    if (item) { setVisual({ item, leaving: false }); return; }
    setVisual(previous => previous ? { ...previous, leaving: true } : null);
    const timer = setTimeout(() => setVisual(null), 220);
    return () => clearTimeout(timer);
  }, [item]);
  const shown = visual?.item;
  return <div className="notification-overlay" aria-live="polite" aria-atomic="true">
    {shown && <div key={shown.id} className="notification-bubble" data-type={shown.type} data-leaving={visual.leaving || undefined}
      onClick={() => onDismiss(shown.id)}>
      <button type="button" className="notification-body">
        <span className="notification-icon" aria-hidden="true">{shown.type === 'success'
          ? <CircleCheck size={19} strokeWidth={2.5} /> : shown.type === 'info'
            ? <Info size={19} strokeWidth={2.5} /> : <CircleAlert size={19} strokeWidth={2.5} />}</span>
        <span className="notification-message">{t(shown.localizationKey, shown.params)}</span>
      </button>
      <button type="button" className="notification-close" aria-label={t('app.close')}><X size={10} strokeWidth={3} /></button>
    </div>}
  </div>;
}
