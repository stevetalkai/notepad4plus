import { useSyncExternalStore } from 'react';
import { t } from '../../i18n/zh-Hans.js';
import { TOOLBAR_ITEMS, REQUIRED_TOOLBAR_ITEMS } from './toolbarItems.js';
import { toolbarVisibilityStore } from './ToolbarVisibilityStore.js';
import { ToolbarItemIcon } from './ToolbarItemIcon.jsx';
import './toolbarPreferences.css';

const choices = TOOLBAR_ITEMS.filter(item => !REQUIRED_TOOLBAR_ITEMS.has(item.id));

export function ToolbarSettings() {
  const store = toolbarVisibilityStore();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return <section className="toolbar-preferences" aria-labelledby="toolbar-preferences-title">
    <div className="toolbar-preferences-heading">
      <h3 id="toolbar-preferences-title">{t('app.settings.toolbar.section')}</h3>
      <div className="toolbar-preferences-actions">
        <button type="button" onClick={store.compact}>{t('app.settings.toolbar.essentials')}</button>
        <button type="button" disabled={!state.hidden.length} onClick={store.showAll}>{t('app.settings.toolbar.show_all')}</button>
      </div>
    </div>
    <div className="toolbar-preferences-grid">
      {choices.map(({ id, key, iconKey }) => <label key={id}>
        <input type="checkbox" checked={!state.hidden.includes(id)} onChange={event => store.setVisible(id, event.target.checked)} />
        <ToolbarItemIcon iconKey={iconKey} size={18} symbolSize={13} />
        <span className="toolbar-preferences-label">{t(`app.${key}`)}</span>
      </label>)}
    </div>
    <p>{t('app.settings.toolbar.hint', { settings: t('app.settings'), about: t('app.about') })}</p>
  </section>;
}
