import { useEffect, useState } from 'react';
import { t, errorMessage } from '../../i18n/zh-Hans.js';

export function SnapshotSettings({ platform }) {
  const [preferences, setPreferences] = useState(null);
  const [selected, setSelected] = useState(5);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    let cancelled = false;
    platform.getSnapshotPreferences().then((next) => {
      if (!cancelled) { setPreferences(next); setSelected(next.retention); }
    }).catch((failure) => { if (!cancelled) setError(errorMessage(failure)); });
    return () => { cancelled = true; };
  }, [platform]);
  const apply = async () => {
    setBusy(true); setError(null);
    try { const next = await platform.setSnapshotRetention(selected); setPreferences(next); setSelected(next.retention); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  };
  return <div className="snapshot-settings"><label>{t('app.snapshot_retention')}
    <select value={selected} disabled={!preferences || busy || !!preferences.warning} onChange={(event) => setSelected(Number(event.target.value))}>
      {Array.from({ length: 8 }, (_, index) => index + 3).map((count) => <option key={count} value={count}>{t('app.snapshot_retention_count', { count })}</option>)}
    </select></label>
    <p>{t('app.snapshot_retention_detail')}</p>
    {preferences?.warning && <p role="alert" className="history-error">{t('app.snapshot_preferences_warning')}<br />{preferences.warning}</p>}
    {error && <p role="alert" className="history-error">{error}</p>}
    <button disabled={!preferences || busy || selected === preferences.retention || !!preferences.warning} onClick={apply}>
      {t(busy ? 'app.saving_snapshot_preferences' : 'app.save_snapshot_preferences')}</button>
  </div>;
}
