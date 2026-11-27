import { t, errorMessage } from '../../i18n/zh-Hans.js';

// Selection execution is available even when the script window is closed.
export function ScriptStatusNotice({ state, panelOpen }) {
  if (panelOpen || state.preview || (!state.error && !state.notice)) return null;
  return <div className={`development-notice${state.error ? ' recovery-warning' : ''}`}
    role={state.error ? 'alert' : 'status'} data-script-status>
    {state.error ? errorMessage(state.error) : t(`app.error.${state.notice.code}`)}
  </div>;
}
