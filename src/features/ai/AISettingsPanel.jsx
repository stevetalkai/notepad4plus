import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Gift, KeyRound, Link2, PlugZap, RotateCcw, ShieldCheck, Trash2, XCircle } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { desktop } from '../../platform/desktop.js';
import { aiErrorMessage, providerName } from './aiMessages.js';
import { useAISettings } from './useAISettings.js';
import { AI_LINKS, inMainlandChina, openAILink } from './aiLinks.js';
import { FreeAPIGuideDialog } from './FreeAPIGuideDialog.jsx';
import { DeepSeekGuideDialog } from './DeepSeekGuideDialog.jsx';
import './aiSettings.css';

// Fixed main AISettingsTabView: key, Base URL with known providers, model with
// recommendations, connection test and privacy note. The key field never shows
// the saved key; typing a new one replaces it.
export function AISettingsPanel({ platform = desktop }) {
  const { settings, error, save, saveKey } = useAISettings(platform);
  const [key, setKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [baseURL, setBaseURL] = useState('');
  const [model, setModel] = useState('');
  const [test, setTest] = useState(null);
  const [guide, setGuide] = useState(null);
  const testing = useRef(false);
  useEffect(() => {
    if (!settings) return;
    setBaseURL(settings.baseUrl); setModel(settings.model);
  }, [settings?.baseUrl, settings?.model]);
  if (!settings) return <div className="ai-settings-panel"><p className={error ? 'ai-settings-error' : 'settings-feature-note'}>{error || '…'}</p></div>;

  const commitKey = async () => { if (key.trim()) { await saveKey(key); setKey(''); setTest(null); } };
  const commitBaseURL = () => { if (baseURL !== settings.baseUrl) { save({ baseUrl: baseURL }); setTest(null); } };
  const commitModel = () => { if (model !== settings.model) { save({ model }); setTest(null); } };
  const chooseProvider = id => {
    const provider = settings.knownProviders.find(item => item.id === id);
    if (provider) { save({ baseUrl: provider.defaultBaseUrl, model: provider.models[0] ?? settings.model }); setTest(null); }
  };
  const testConnection = async () => {
    if (testing.current) return;
    testing.current = true; setTest({ running: true });
    try {
      const reply = await platform.testAiConnection();
      setTest({ ok: true, text: reply.trim() ? reply.trim().slice(0, 40) : t('app.settings.ai.connection_valid') });
    } catch (failure) { setTest({ ok: false, text: aiErrorMessage(failure) }); }
    finally { testing.current = false; }
  };
  const unknown = settings.provider === 'unknown';
  const onEnter = commit => event => { if (event.key === 'Enter') { event.preventDefault(); commit(); } };

  return <div className="ai-settings-panel">
    <header className="ai-settings-header">
      <h3>{t('app.settings.ai.title')}</h3>
      <p>{t('app.settings.ai.subtitle')}</p>
    </header>

    <section className="ai-settings-section">
      <div className="ai-settings-label"><KeyRound size={14} />{t('app.settings.ai.api_key')}</div>
      <div className="ai-settings-field">
        <input type={showKey ? 'text' : 'password'} className="ai-key-input" value={key} placeholder="sk-..."
          autoComplete="off" spellCheck={false} aria-label={t('app.settings.ai.api_key')}
          onChange={event => setKey(event.target.value)} onBlur={commitKey} onKeyDown={onEnter(commitKey)} />
        <button type="button" className="ai-icon-button" onClick={() => setShowKey(value => !value)}
          title={t(showKey ? 'app.settings.ai.hide_key' : 'app.settings.ai.show_key')}
          aria-label={t(showKey ? 'app.settings.ai.hide_key' : 'app.settings.ai.show_key')}>
          {showKey ? <EyeOff size={14} /> : <Eye size={14} />}</button>
        {settings.hasKey && <button type="button" className="ai-text-button" onClick={() => { saveKey(''); setTest(null); }}>
          <Trash2 size={13} />{t('app.ai_clear_key')}</button>}
      </div>
      {settings.hasKey ? <p className="ai-settings-ok"><CheckCircle2 size={13} />{t('app.ai_key_saved_system')}
        <span className="ai-settings-hint"> {t('app.ai_key_replace_hint')}</span></p>
        : <div className="ai-settings-links">
          <button type="button" className="ai-link-button" onClick={() => inMainlandChina() ? setGuide('deepseek')
            : openAILink(AI_LINKS.deepSeekKeys)}><Link2 size={13} />{t('app.ai_get_deepseek_key')}</button>
          <button type="button" className="ai-link-button" onClick={() => openAILink(AI_LINKS.openAIKeys)}>
            <Link2 size={13} />{t('app.settings.ai.get_key_link')}</button>
        </div>}
      {settings.keyStorage === 'session' && <p className="ai-settings-warning">{t('app.ai_key_session_only')}</p>}
      <button type="button" className="ai-gift-button" onClick={() => setGuide('free')}><Gift size={14} />{t('app.settings.ai.free_api_button')}</button>
    </section>

    <section className="ai-settings-section">
      <div className="ai-settings-label">{t('app.settings.ai.base_url')}</div>
      <div className="ai-settings-field">
        <input type="text" className="ai-wide-input" value={baseURL} placeholder="https://api.openai.com/v1" spellCheck={false}
          aria-label={t('app.settings.ai.base_url')} onChange={event => setBaseURL(event.target.value)}
          onBlur={commitBaseURL} onKeyDown={onEnter(commitBaseURL)} />
        <select value="" aria-label={t('app.settings.ai.base_url_known_providers_help')}
          title={t('app.settings.ai.base_url_known_providers_help')} onChange={event => chooseProvider(event.target.value)}>
          <option value="" disabled>{t('app.settings.ai.base_url_known_providers_help')}</option>
          {settings.knownProviders.map(provider => <option key={provider.id} value={provider.id}>{providerName(provider.id)}</option>)}
        </select>
        <button type="button" className="ai-text-button" onClick={() => { save({ baseUrl: 'https://api.openai.com/v1' }); setTest(null); }}>
          <RotateCcw size={13} />{t('app.settings.ai.base_url_reset')}</button>
      </div>
      <p className="ai-settings-hint">{t('app.settings.ai.base_url_hint')}</p>
    </section>

    <section className="ai-settings-section">
      <div className="ai-settings-label">{t('app.settings.ai.model')}</div>
      <div className="ai-settings-field">
        <input type="text" className="ai-wide-input" value={model} spellCheck={false} aria-label={t('app.settings.ai.model')}
          onChange={event => setModel(event.target.value)} onBlur={commitModel} onKeyDown={onEnter(commitModel)} />
        <select value="" disabled={unknown} aria-label={t('app.settings.ai.model_hint')}
          onChange={event => { setModel(event.target.value); save({ model: event.target.value }); setTest(null); }}>
          <option value="" disabled>{unknown ? providerName('unknown') : providerName(settings.provider)}</option>
          {settings.recommendedModels.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
      </div>
      <p className="ai-settings-hint">{t('app.settings.ai.model_hint')}</p>
    </section>

    <section className="ai-settings-section">
      <div className="ai-settings-field">
        <button type="button" className="ai-test-button" disabled={!settings.hasKey || !!test?.running} onClick={testConnection}>
          <PlugZap size={14} />{t(test?.running ? 'app.settings.ai.connecting' : 'app.settings.ai.test_connection')}</button>
        {!settings.hasKey && <span className="ai-settings-hint">{t('app.settings.ai.enter_api_key_first')}</span>}
        {test && !test.running && <span className={test.ok ? 'ai-settings-ok' : 'ai-settings-error'}>
          {test.ok ? <CheckCircle2 size={13} /> : <XCircle size={13} />}<span className="ai-test-text">{test.text}</span></span>}
      </div>
    </section>

    {error && <p className="ai-settings-error" role="alert">{error}</p>}
    <p className="ai-privacy-note"><ShieldCheck size={14} />{t('app.ai_privacy_note_system')}</p>
    {guide === 'free' && <FreeAPIGuideDialog onClose={() => setGuide(null)} />}
    {guide === 'deepseek' && <DeepSeekGuideDialog onClose={() => setGuide(null)} />}
  </div>;
}
