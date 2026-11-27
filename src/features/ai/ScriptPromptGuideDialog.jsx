import { useEffect, useRef, useState } from 'react';
import { Copy, Sparkles, X } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { buildScriptPrompt, SCRIPT_PURPOSES } from './scriptAssistant.js';
import './scriptAssistant.css';

// Fixed main ScriptAIPromptGuideSheet: an offline prompt to paste into any AI
// chat; no network request and no Pro check.
export function ScriptPromptGuideDialog({ clipboardPlatform, onClose }) {
  const ref = useRef(null);
  const [purpose, setPurpose] = useState('create');
  const [goal, setGoal] = useState('');
  const [prompt, setPrompt] = useState(() => buildScriptPrompt('', 'create'));
  const [status, setStatus] = useState('');
  useEffect(() => { ref.current.showModal(); }, []);
  const choose = value => { setPurpose(value); setPrompt(buildScriptPrompt(goal, value)); };
  const copy = async () => {
    try {
      await clipboardPlatform.writeClipboardText({ text: prompt, columnBlockLineCount: null });
      setStatus(t('app.ai_prompt_copied_paste_it_into_ai_to_generate_js'));
    } catch (error) { setStatus(error?.message ?? String(error?.code ?? error)); }
  };
  return <dialog className="app-dialog script-prompt-guide" ref={ref} aria-labelledby="script-guide-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="dialog-heading">
      <h2 id="script-guide-title"><Sparkles size={18} />{t('app.ai_prompt_guide')}</h2>
      <button onClick={onClose} aria-label={t('app.dismiss_dialog')}><X size={16} /></button>
    </div>
    <p className="script-guide-intro">{t('app.describe_your_script_goal_to_generate_a_prompt_you_can_copy_into_ai')}</p>
    <div className="script-assistant-purposes" role="radiogroup">
      {SCRIPT_PURPOSES.map(value => <button key={value} role="radio" aria-checked={purpose === value}
        className={purpose === value ? 'is-selected' : ''} onClick={() => choose(value)}>{t(`app.ai_prompt_purpose_${value}`)}</button>)}
    </div>
    <label className="script-guide-goal"><span>{t('app.script_goal')}</span>
      <textarea value={goal} placeholder={t('app.script_goal_placeholder')} onChange={event => setGoal(event.target.value)} /></label>
    <div className="script-guide-buttons">
      <button disabled={!goal.trim()} onClick={() => { setPrompt(buildScriptPrompt(goal, purpose)); setStatus(t('app.ai_prompt_generated')); }}>
        <Sparkles size={13} />{t('app.generate_prompt')}</button>
      <button onClick={copy}><Copy size={13} />{t('app.copy_prompt')}</button>
      {status && <span className="script-guide-status" role="status">{status}</span>}
    </div>
    <div className="script-guide-prompt"><span>{t('app.prompt_content_copy_to_ai')}</span><pre>{prompt}</pre></div>
    <div className="dialog-actions">
      <span className="script-guide-footer">{t('app.send_this_prompt_to_ai_then_copy_the_generated_script_back_into_the')}</span>
      <button className="primary-button" onClick={onClose}>{t('app.close')}</button>
    </div>
  </dialog>;
}
