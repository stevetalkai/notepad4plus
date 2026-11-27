import { useEffect, useRef } from 'react';
import { Download, LoaderCircle } from 'lucide-react';
import { t, errorMessage } from '../../i18n/zh-Hans.js';
import { trimScriptName } from './scriptPluginPresentation.js';
import './scriptLibraryUi.css';

export function ScriptSaveCopyDialog({ state, actions, library, editable }) {
  return state?.open ? <OpenSaveCopy state={state} actions={actions} library={library} editable={editable} /> : null;
}

function OpenSaveCopy({ state, actions, library, editable }) {
  const ref = useRef(null), submitting = useRef(false);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal(); dialog.querySelector('input')?.focus();
    return () => dialog.close();
  }, []);
  const message = state.error?.localizationKey ? t(state.error.localizationKey, state.error.params)
    : state.error ? errorMessage(state.error) : null;
  const emptyName = !trimScriptName(state.name);
  const fieldsDisabled = state.saving || !!state.createdId;
  const save = async event => {
    event.preventDefault();
    if (submitting.current || state.saving || emptyName || !library.ready || !library.writable) return;
    submitting.current = true;
    try { await actions.saveCopy(); } finally { submitting.current = false; }
  };
  return <dialog ref={ref} className="app-dialog script-save-copy-dialog" aria-labelledby="script-save-copy-title"
    onCancel={event => { event.preventDefault(); if (!state.saving) actions.closeSaveCopy(); }}>
    <form onSubmit={save} onKeyDown={event => { if (event.key === 'Escape' && event.nativeEvent?.isComposing) event.preventDefault(); }}>
      <header className="script-save-copy-heading"><Download size={18} /><div>
        <h2 id="script-save-copy-title">{t(editable ? 'app.save_as_my_script' : 'app.copy_as_my_script')}</h2>
        <p>{t('app.saved_scripts_appear_in_my_scripts_group')}</p>
      </div></header>
      <div className="script-save-copy-fields">
        <label><span>{t('app.script_name')}</span><input type="text" value={state.name} disabled={fieldsDisabled}
          placeholder={t('app.example_clean_itunes_codes')} onChange={event => actions.setSaveName(event.target.value)} /></label>
        <label><span>{t('app.script_description_optional')}</span><input type="text" value={state.summary} disabled={fieldsDisabled}
          placeholder={t('app.example_keep_valid_16_char_codes_starting_with_x')} onChange={event => actions.setSaveSummary(event.target.value)} /></label>
        {state.saving && <p className="script-save-copy-progress" role="status"><LoaderCircle size={12} />{t('app.script_library_saving')}</p>}
        {message && <p className="script-save-copy-error" role="alert">{message}</p>}
      </div>
      <footer className="dialog-actions"><button type="button" disabled={state.saving} onClick={actions.closeSaveCopy}>{t('app.cancel')}</button>
        <button type="submit" className="primary-button" disabled={state.saving || emptyName || !library.ready || !library.writable}>
          {t(state.createdId ? 'app.script_library_retry_selection' : 'app.save')}</button>
      </footer>
    </form>
  </dialog>;
}
