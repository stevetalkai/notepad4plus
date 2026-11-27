import { useEffect, useRef } from 'react';
import { FileUp, LoaderCircle } from 'lucide-react';
import { t, errorMessage } from '../../i18n/zh-Hans.js';
import { SCRIPT_CATEGORIES } from './scriptCatalog.js';
import './scriptPackage.css';

export function ScriptPackageImportDialog({ state, actions }) {
  return state?.open && state.candidate ? <OpenPackageImport state={state} actions={actions} /> : null;
}

function OpenPackageImport({ state, actions }) {
  const ref = useRef(null), submitting = useRef(false);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal(); dialog.querySelector('[data-default-focus]')?.focus();
    return () => dialog.close();
  }, []);
  const candidate = state.candidate;
  const category = SCRIPT_CATEGORIES.find(item => item.id === candidate.categoryRawValue);
  const categoryText = category ? t(category.titleKey) : candidate.categoryRawValue;
  // Fixed main WorkflowTemplateStore:210–225: category, blank line, first 14
  // source lines. Preserve the source's blank lines and whitespace verbatim.
  const preview = `${t('app.share_package_category_label', { category: categoryText })}\n\n`
    + candidate.source.split('\n').slice(0, 14).join('\n');
  const blocked = !!state.busy || !!state.saving;
  const message = state.error?.localizationKey ? t(state.error.localizationKey, state.error.params)
    : state.error ? errorMessage(state.error) : null;
  const confirm = async event => {
    event.preventDefault();
    if (blocked || submitting.current) return;
    submitting.current = true;
    try { await actions.confirmPackage(); } finally { submitting.current = false; }
  };
  return <dialog ref={ref} className="app-dialog script-package-import-dialog" aria-labelledby="script-package-import-title"
    onCancel={event => { event.preventDefault(); if (!blocked) actions.closePackage(); }}>
    <form onSubmit={confirm} onKeyDown={event => {
      if (event.key === 'Escape' && event.nativeEvent?.isComposing) event.preventDefault();
    }}>
      <header className="script-package-heading"><FileUp size={18} />
        <h2 id="script-package-import-title">{t('app.share_package_import_title')}</h2></header>
      <div className="script-package-body">
        <div className="script-package-details">
          <p>{t('app.share_package_file_label', { fileName: candidate.fileName })}</p>
          <p>{t('app.share_package_type_script')}</p>
          <p>{t('app.share_package_name_label', { name: candidate.name })}</p>
          <p>{t('app.share_package_summary_label', { summary: candidate.summary || '-' })}</p>
        </div>
        <textarea className="script-package-source-preview" readOnly value={preview}
          aria-label={t('app.script_source')} spellCheck={false} />
        {state.saving && <p className="script-package-progress" role="status"><LoaderCircle size={12} />{t('app.script_library_saving')}</p>}
        {message && <p className="script-package-error" role="alert">{message}</p>}
      </div>
      <footer className="dialog-actions"><button type="button" disabled={blocked} onClick={actions.closePackage}>{t('app.cancel')}</button>
        <button type="submit" className="primary-button" data-default-focus disabled={blocked}>
          {t(state.createdId ? 'app.script_library_retry_selection' : 'app.import_action')}</button></footer>
    </form>
  </dialog>;
}
