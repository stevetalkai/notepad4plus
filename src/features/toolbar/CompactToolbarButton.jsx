import { useEffect, useState, useSyncExternalStore } from 'react';
import { Minimize2, Maximize2 } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { toolbarVisibilityStore } from './ToolbarVisibilityStore.js';
import './toolbarPreferences.css';

export function CompactToolbarButton({ busy }) {
  const store = toolbarVisibilityStore(), state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [ready, setReady] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setReady(true), 1000); return () => clearTimeout(timer); }, []);
  const Icon = state.compact ? Maximize2 : Minimize2;
  const key = state.compact ? 'restore' : 'enable';
  return <div className="compact-toolbar-control">
    <button className="compact-toolbar-button" disabled={busy} aria-pressed={state.compact}
      title={t(`app.toolbar.compact.${key}_help`)} aria-label={t(`app.toolbar.compact.${key}`)} onClick={store.toggleCompact}><Icon size={17} /></button>
    {ready && !state.tipSeen && !state.compact && !busy && <div className="compact-toolbar-tip" role="dialog" aria-label={t('app.toolbar.compact.tip_title')}
      onKeyDown={event => { if (event.key === 'Escape') store.dismissTip(); }}>
      <strong>{t('app.toolbar.compact.tip_title')}</strong><p>{t('app.toolbar.compact.tip_message')}</p>
      <button onClick={store.toggleCompact}>{t('app.toolbar.compact.tip_try')}</button>
      <button onClick={store.dismissTip}>{t('app.toolbar.compact.tip_dismiss')}</button>
    </div>}
  </div>;
}
