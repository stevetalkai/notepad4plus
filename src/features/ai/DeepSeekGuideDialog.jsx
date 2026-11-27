import { useEffect, useRef } from 'react';
import { ExternalLink, X, Zap } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { AI_LINKS, openAILink } from './aiLinks.js';

// Fixed main DeepSeekMainlandGuideSheet: intentionally not localized; it is
// shown only when the system region is mainland China.
const STEPS = [
  ['注册账户并充值', '打开 DeepSeek Platform，注册/登录账号。建议先充值 5 元左右做测试，确认模型和调用都正常。'],
  ['获取 API Key', '进入 API Keys 页面，新建一个 API Key。创建后请立即复制保存，通常只显示一次。'],
  ['回填 API Key', '回到本页，把复制的 API Key 粘贴到上方输入框，再点击“测试连接”。'],
];

export function DeepSeekGuideDialog({ onClose }) {
  const ref = useRef(null);
  useEffect(() => { ref.current.showModal(); }, []);
  return <dialog className="app-dialog ai-deepseek-dialog" ref={ref} aria-labelledby="ai-deepseek-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="dialog-heading">
      <h2 id="ai-deepseek-title"><Zap size={18} />推荐使用 DeepSeek API Key</h2>
      <button onClick={onClose} aria-label={t('app.dismiss_dialog')}><X size={16} /></button>
    </div>
    <p>适合大陆区用户：先完成账号、充值和 API Key 获取，再回到这里填写密钥。</p>
    <div className="ai-deepseek-price"><strong>价格提示</strong>
      <span>强烈建议使用 API Key：DeepSeek V4 Flash 极其便宜，100 万 token 约 3 元。粗略按 1 token 约等于 1 个汉字估算，可理解为约 80-100 万汉字级别；实际费用以官方计费、输入/输出比例和模型分词为准。</span></div>
    <ol className="ai-deepseek-steps">
      {STEPS.map(([title, detail], index) => <li key={title}><span className="ai-guide-index">{index + 1}</span>
        <div><strong>{title}</strong><p>{detail}</p></div></li>)}
    </ol>
    <div className="dialog-actions">
      <button onClick={onClose}>稍后再说</button>
      <button className="primary-button" data-default-focus onClick={() => openAILink(AI_LINKS.deepSeekKeys)}>
        <ExternalLink size={13} /> 打开 DeepSeek Platform</button>
    </div>
  </dialog>;
}
