import { useEffect, useRef, useState } from 'react';
import { Palette, Grid2X2, SlidersHorizontal, Braces, Sparkles, X } from 'lucide-react';
import { t, SUPPORTED_LOCALES, getLocalePreference, setLocale } from '../../i18n/zh-Hans.js';
import { EditorSettingsPanel } from './EditorSettingsPanel.jsx';
import { EditorLanguageNotice } from './EditorLanguageNotice.jsx';
import { ThemePackPanel } from '../themes/ThemePackPanel.jsx';
import { IconPackPanel } from '../icons/IconPackPanel.jsx';
import './settings.css';
import { contributions } from '../../extensions.js';
import { SnippetSettingsPanel } from '../snippets/SnippetSettingsPanel.jsx';
import { AISettingsPanel } from '../ai/AISettingsPanel.jsx';
import { ToolbarSettings } from '../toolbar/ToolbarSettings.jsx';

const tabs = [
  ['appearance', Palette], ['icons', Grid2X2], ['editor', SlidersHorizontal],
  ['snippets', Braces], ['ai', Sparkles],
];

export function SettingsDialog({ dialog, finish, appearance, updateAppearance, snippets }) {
  const ref = useRef(null);
  const initialTab = ['snippets', 'ai'].includes(dialog.initialTab) ? dialog.initialTab : 'appearance';
  const [tab, setTab] = useState(initialTab);
  const [horizontalTabs, setHorizontalTabs] = useState(false);
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 680px)');
    const syncOrientation = () => setHorizontalTabs(narrow.matches);
    syncOrientation();
    narrow.addEventListener('change', syncOrientation);
    return () => narrow.removeEventListener('change', syncOrientation);
  }, []);
  // An extension may replace the theme panel; it receives the same props.
  const ThemePanel = contributions('themePackPanel')[0] ?? ThemePackPanel;
  useEffect(() => { ref.current.showModal(); ref.current.querySelector('[data-default-focus]')?.focus(); }, []);
  return <dialog className="app-dialog settings-dialog" ref={ref} aria-labelledby="settings-title"
    onCancel={(event) => { event.preventDefault(); finish('cancel'); }}>
    <div className="dialog-heading"><h2 id="settings-title">{t('app.settings')}</h2>
      <button onClick={() => finish('cancel')} aria-label={t('app.dismiss_dialog')}><X size={16} /></button>
    </div>
    <nav className="settings-tabs" role="tablist" aria-label={t('app.settings')} aria-orientation={horizontalTabs ? 'horizontal' : 'vertical'} onKeyDown={(event) => {
      const nextKey = event.key === 'ArrowRight' || (!horizontalTabs && event.key === 'ArrowDown');
      const previousKey = event.key === 'ArrowLeft' || (!horizontalTabs && event.key === 'ArrowUp');
      if (!nextKey && !previousKey && event.key !== 'Home' && event.key !== 'End') return;
      event.preventDefault();
      const current = tabs.findIndex(([id]) => id === tab);
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
        : (current + (nextKey ? 1 : -1) + tabs.length) % tabs.length;
      const [next] = tabs[index];
      setTab(next);
      ref.current.querySelector(`#settings-tab-${next}`)?.focus();
    }}>
      {tabs.map(([id, Icon]) => <button type="button" key={id} role="tab" tabIndex={tab === id ? 0 : -1}
        aria-selected={tab === id} aria-controls={`settings-panel-${id}`} id={`settings-tab-${id}`}
        data-default-focus={id === initialTab ? true : undefined}
        onClick={() => setTab(id)}><Icon size={15} aria-hidden="true" />{t(id === 'ai' ? 'app.settings.tab.ai' : `app.settings_${id}`)}</button>)}
    </nav>
    <div className={`settings-panel settings-panel-${tab}`} role="tabpanel" id={`settings-panel-${tab}`} aria-labelledby={`settings-tab-${tab}`} tabIndex={0}>
      {tab === 'appearance' ? <div className="appearance-settings-panel">
        <label className="preference-row"><span>{t('app.theme')}</span><select disabled={!!appearance.customTheme} value={appearance.theme}
          onChange={(event) => updateAppearance({ theme: event.target.value })}>
          <option value="light">{t('app.theme_light')}</option><option value="dark">{t('app.theme_dark')}</option>
        </select></label>
        <label className="preference-row"><span>{t('app.interface_language')}</span><select value={getLocalePreference()}
          onChange={(event) => setLocale(event.target.value)}>
          <option value="system">{t('app.interface_language_system')}</option>
          {SUPPORTED_LOCALES.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <EditorLanguageNotice />
        <ThemePanel mode={appearance.theme} selectedId={appearance.themePackId}
          onSelect={(themePackId) => updateAppearance({ themePackId })} />
      </div> : tab === 'icons' ? <><ToolbarSettings /><IconPackPanel selectedId={appearance.iconPackId}
        onSelect={(iconPackId) => updateAppearance({ iconPackId })} /></>
        : tab === 'snippets' ? <SnippetSettingsPanel store={snippets} />
        : tab === 'ai' ? <AISettingsPanel />
        : <EditorSettingsPanel appearance={appearance} update={updateAppearance} platform={dialog.platform} />}
    </div>
    <div className="dialog-actions"><button className="primary-button" onClick={() => finish('ok')}>{t('app.ok')}</button></div>
  </dialog>;
}
