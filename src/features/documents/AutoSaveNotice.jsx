import { t } from '../../i18n/zh-Hans.js';

export function AutoSaveNotice({ warning }) {
  if (!warning) return null;
  const key = warning.code === 'snapshot' ? 'app.auto_save_history_failed'
    : warning.code === 'session' ? 'app.auto_save_draft_failed' : 'app.auto_save_failed';
  return <div className="development-notice recovery-warning" role="alert"
    title={[warning.name, warning.detail].filter(Boolean).join('\n')}>{t(key)}</div>;
}
