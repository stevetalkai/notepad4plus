import { useEffect, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Gift, X } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { desktop } from '../../platform/desktop.js';
import { AI_LINKS, openAILink } from './aiLinks.js';
import { providerName } from './aiMessages.js';

// Fixed main FreeAPIGuideSheet: four provider cards in recommended order.
const PROVIDERS = [
  { id: 'deepseek', symbol: 'D', name: () => 'DeepSeek', tone: 'teal', baseURL: 'https://api.deepseek.com',
    model: 'deepseek-v4-flash', link: AI_LINKS.deepSeekPlatform },
  { id: 'openai', symbol: 'O', name: () => 'OpenAI', tone: 'green', baseURL: 'https://api.openai.com/v1',
    modelHint: true, link: AI_LINKS.openAIKeys },
  { id: 'zhipu', symbol: 'Z', name: () => `${providerName('zhipu')} GLM`, tone: 'blue', baseURL: 'https://open.bigmodel.cn/api/paas/v4',
    modelHint: true, link: AI_LINKS.zhipuInvite },
  { id: 'openrouter', symbol: 'C', name: () => 'Claude via OpenRouter', tone: 'orange', baseURL: 'https://openrouter.ai/api/v1',
    modelHint: true, link: AI_LINKS.openRouterKeys },
];

function CopyValue({ value }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  return <span className="ai-guide-value"><code>{value}</code>
    <button type="button" className="ai-icon-button" title={t('app.settings.ai.free_api.copy')} aria-label={t('app.settings.ai.free_api.copy')}
      onClick={async () => {
        try { await desktop.writeClipboardText({ text: value }); } catch { await globalThis.navigator?.clipboard?.writeText(value).catch(() => {}); }
        setCopied(true); clearTimeout(timer.current); timer.current = setTimeout(() => setCopied(false), 1500);
      }}>{copied ? <Check size={13} /> : <Copy size={13} />}</button></span>;
}

export function FreeAPIGuideDialog({ onClose }) {
  const ref = useRef(null);
  useEffect(() => { ref.current.showModal(); }, []);
  const key = name => t(`app.settings.ai.free_api.${name}`);
  return <dialog className="app-dialog ai-guide-dialog" ref={ref} aria-labelledby="ai-free-guide-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="dialog-heading">
      <h2 id="ai-free-guide-title"><Gift size={18} />{key('title')}<span className="ai-guide-subtitle">{key('title_sub')}</span></h2>
      <button onClick={onClose} aria-label={t('app.dismiss_dialog')}><X size={16} /></button>
    </div>
    <div className="ai-guide-body">
      <p className="ai-guide-section"><strong>{key('section.recommended')}</strong> {key('section.recommended_note')}</p>
      {PROVIDERS.map((provider, index) => <article key={provider.id} className="ai-guide-card">
        <div className="ai-guide-card-head">
          <span className="ai-guide-index">{index + 1}</span>
          <span className={`ai-guide-symbol tone-${provider.tone}`}>{provider.symbol}</span>
          <strong>{provider.name()}</strong>
          <span className={`ai-guide-badge tone-${provider.tone}`}>{key(`provider.${provider.id}.badge`)}</span>
          <button type="button" className="ai-text-button ai-guide-open" onClick={() => openAILink(provider.link)}>
            <ExternalLink size={13} />{key('open_link')}</button>
        </div>
        <p className="ai-guide-summary">{key(`provider.${provider.id}.summary`)}</p>
        <dl>
          <dt>{key('best_for_label')}</dt><dd>{key(`provider.${provider.id}.best_for`)}</dd>
          <dt>{key('free_policy_label')}</dt><dd>{key(`provider.${provider.id}.free_policy`)}</dd>
          <dt>{key('base_url_label')}</dt><dd><CopyValue value={provider.baseURL} /></dd>
          <dt>{key('model_label')}</dt><dd>{provider.model ? <CopyValue value={provider.model} /> : key(`provider.${provider.id}.model_hint`)}</dd>
        </dl>
      </article>)}
      <p className="ai-guide-disclaimer">{key('disclaimer')}</p>
    </div>
    <div className="dialog-actions"><button className="primary-button" data-default-focus onClick={onClose}>{key('done')}</button></div>
  </dialog>;
}
