import { useEffect, useRef } from 'react';
import { Play } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import './scriptPinning.css';

export function ScriptPinnedRunDialog({ state, actions }) {
  return state?.open ? <OpenPinnedRun state={state} actions={actions} /> : null;
}

function OpenPinnedRun({ state, actions }) {
  const ref = useRef(null), submitting = useRef(false);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal(); dialog.querySelector('[data-default-focus]')?.focus();
    return () => dialog.close();
  }, []);
  const confirm = async event => {
    event.preventDefault();
    if (state.busy || submitting.current) return;
    submitting.current = true;
    try { await actions.confirmPinnedRun(); } finally { submitting.current = false; }
  };
  return <dialog ref={ref} className="app-dialog script-pinned-run-dialog" aria-labelledby="script-pinned-run-title"
    onCancel={event => { event.preventDefault(); if (!state.busy && !submitting.current) actions.closePinnedRun(); }}>
    <form onSubmit={confirm} onKeyDown={event => {
      if (event.key === 'Escape' && (event.nativeEvent?.isComposing || event.isComposing || event.keyCode === 229)) event.preventDefault();
    }}>
      <header className="script-pinned-run-heading"><Play size={22} aria-hidden="true" />
        <h2 id="script-pinned-run-title">{t('app.confirm_run_script_placeholder', { name: state.name })}</h2>
      </header>
      <p>{t('app.confirm_run_pinned_script_message_placeholder', { name: state.name })}</p>
      <footer className="dialog-actions">
        <button type="button" disabled={!!state.busy} onClick={() => {
          if (!state.busy && !submitting.current) actions.closePinnedRun();
        }}>{t('app.cancel')}</button>
        <button type="submit" className="primary-button" data-default-focus disabled={!!state.busy}>{t('app.run')}</button>
      </footer>
    </form>
  </dialog>;
}
