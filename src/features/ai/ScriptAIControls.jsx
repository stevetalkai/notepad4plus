import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { ScriptPromptGuideDialog } from './ScriptPromptGuideDialog.jsx';
import './scriptAssistant.css';

// Fixed main ScriptPanelView (87-94): the always-available offline prompt guide.
export function ScriptAIGuideButton({ clipboardPlatform }) {
  const [open, setOpen] = useState(false);
  return <>
    <button className="script-tool" title={t('app.ai_guide')} aria-label={t('app.ai_prompt_guide')} onClick={() => setOpen(true)}>
      <Sparkles size={15} /></button>
    {open && <ScriptPromptGuideDialog clipboardPlatform={clipboardPlatform} onClose={() => setOpen(false)} />}
  </>;
}
