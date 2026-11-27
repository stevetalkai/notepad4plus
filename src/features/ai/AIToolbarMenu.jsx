import { useSyncExternalStore } from 'react';
import { CircleMinus, FileCheck2, Globe, Quote, Settings2, ShieldCheck, Sparkles, Wand2 } from 'lucide-react';
import { Popover } from '../../components/Popover.jsx';
import { t } from '../../i18n/zh-Hans.js';
import { PackIcon } from '../icons/PackIcon.jsx';
import { AI_OPERATION_PREFIX } from './aiActions.js';
import { AI_TOOLBAR_OPERATIONS, aiOperationTitleKey } from './aiOperations.js';
import './aiToolbar.css';

// Fixed main ToolbarView AI popover (ToolbarView.swift 417-681): the writing
// assistant, the quick operations without "Explain Code", and AI settings.
const ICONS = { translate: Globe, summarize: Quote, 'fix-grammar': ShieldCheck, 'improve-writing': Wand2, simplify: CircleMinus };
const TONES = { translate: 'blue', summarize: 'teal', 'fix-grammar': 'green', 'improve-writing': 'purple', simplify: 'orange' };

const idle = { busy: false };
const noController = { subscribe: () => () => {}, getSnapshot: () => idle };

export function AIToolbarMenu({ controller, onAction, disabled, writingAssistantBusy = false }) {
  const source = controller ?? noController;
  const state = useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot);
  const unavailable = disabled || state.busy || writingAssistantBusy;
  return <Popover className="ai-toolbar-menu" disabled={disabled}
    label={<span className="toolbar-button color-edit ai-toolbar-button">
      <PackIcon iconKey="ai" Fallback={Sparkles} size={22} symbolSize={14} /><span>{t('app.ai')}</span></span>}>
    {close => <div className="ai-menu-content" role="menu" aria-label={t('app.ai')}>
      <p className="ai-menu-heading"><Wand2 size={14} />{t('app.ai')}</p>
      <button className="ai-menu-feature" role="menuitem" disabled={unavailable}
        onClick={() => { close(); onAction('ai-writing-assistant'); }}>
        <span className="ai-menu-feature-icon"><FileCheck2 size={16} /></span>
        <span><strong>{t('app.writing_assistant.title')}</strong></span>
      </button>
      <div className="ai-menu-divider" role="separator" />
      {AI_TOOLBAR_OPERATIONS.map(({ id }) => {
        const Icon = ICONS[id];
        return <button key={id} className="ai-menu-action" role="menuitem" disabled={unavailable}
          onClick={() => { close(); onAction(`${AI_OPERATION_PREFIX}${id}`); }}>
          <span className={`ai-menu-icon tone-${TONES[id]}`}><Icon size={13} /></span><span>{t(aiOperationTitleKey(id))}</span>
        </button>;
      })}
      <div className="ai-menu-divider" role="separator" />
      <button className="ai-menu-action" role="menuitem" onClick={() => { close(); onAction('ai-settings'); }}>
        <span className="ai-menu-icon tone-gray"><Settings2 size={13} /></span><span>{t('app.ai_settings')}</span>
      </button>
    </div>}
  </Popover>;
}
