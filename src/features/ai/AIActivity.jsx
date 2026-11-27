import { useSyncExternalStore } from 'react';
import { Loader2, Sparkles, X } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import './aiDialogs.css';

// Fixed main StatusBarView AI progress: the running operation and Cancel.
export function AIActivity({ controllers }) {
  const states = controllers.map(controller => useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot));
  const index = states.findIndex(state => state.busy);
  if (index < 0) return null;
  const state = states[index];
  return <div className="ai-activity" role="status" aria-live="polite">
    <Sparkles size={13} className="ai-activity-icon" />
    <Loader2 size={13} className="ai-activity-spinner" />
    <span>{t('app.quickaction.ai_operation', { name: `${state.title}…` })}</span>
    <button type="button" onClick={controllers[index].cancel} aria-label={t('app.cancel')} title={t('app.cancel')}><X size={12} /></button>
  </div>;
}
