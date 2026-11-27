import { useEffect, useRef, useState } from 'react';
import { Globe, X } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { TRANSLATE_LANGUAGES } from './aiOperations.js';
import './aiDialogs.css';

// Fixed main AITranslateSheet: 20 target languages or a custom one; the
// choice is remembered as the next default.
export function AITranslateDialog({ dialog, finish }) {
  const ref = useRef(null);
  const initial = dialog.initial || TRANSLATE_LANGUAGES[0];
  const known = TRANSLATE_LANGUAGES.includes(initial);
  const [language, setLanguage] = useState(known ? initial : TRANSLATE_LANGUAGES[0]);
  const [custom, setCustom] = useState(!known);
  const [customText, setCustomText] = useState(known ? '' : initial);
  const chosen = (custom ? customText : language).trim();
  useEffect(() => { ref.current.showModal(); ref.current.querySelector('[data-default-focus]')?.focus(); }, []);
  const submit = () => { if (chosen) finish({ language: chosen }); };
  return <dialog className="app-dialog ai-translate-dialog" ref={ref} aria-labelledby="ai-translate-title"
    onCancel={event => { event.preventDefault(); finish('cancel'); }}
    onKeyDown={event => { if (event.key === 'Enter' && event.target.tagName !== 'BUTTON') { event.preventDefault(); submit(); } }}>
    <div className="dialog-heading">
      <h2 id="ai-translate-title"><Globe size={18} />{t('app.translate_to')}</h2>
      <button onClick={() => finish('cancel')} aria-label={t('app.dismiss_dialog')}><X size={16} /></button>
    </div>
    <label className="ai-form-row"><span>{t('app.target_language')}</span>
      <select value={language} disabled={custom} onChange={event => setLanguage(event.target.value)} data-default-focus>
        {TRANSLATE_LANGUAGES.map(name => <option key={name} value={name}>{name}</option>)}
      </select></label>
    <label className="ai-form-check"><input type="checkbox" checked={custom} onChange={event => setCustom(event.target.checked)} />
      {t('app.custom_language')}</label>
    {custom && <input type="text" className="ai-form-input" value={customText} autoFocus
      placeholder={t('app.example_languages_placeholder')} onChange={event => setCustomText(event.target.value)} />}
    <div className="dialog-actions">
      <button onClick={() => finish('cancel')}>{t('app.cancel')}</button>
      <button className="primary-button" disabled={!chosen} onClick={submit}>{t('app.translate')}</button>
    </div>
  </dialog>;
}
