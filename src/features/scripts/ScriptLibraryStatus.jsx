import { LoaderCircle, RotateCw } from 'lucide-react';
import { t, errorMessage } from '../../i18n/zh-Hans.js';
import './scriptLibraryUi.css';

export function ScriptLibraryStatus({ library, actions }) {
  if (!library) return null;
  const error = library.error ?? library.warning;
  const loading = !!library.loading;
  const readonly = library.ready && !library.writable;
  const status = loading || (!library.ready && !error) ? 'app.script_library_loading' : library.saving ? 'app.script_library_saving'
    : library.dirty ? 'app.script_library_unsaved' : readonly ? 'app.script_library_readonly' : null;
  if (!status && !error) return null;
  const message = error?.localizationKey ? t(error.localizationKey, error.params) : error ? errorMessage(error) : null;
  return <div className="script-library-status">
    {status && <p role="status">{(loading || library.saving) && <LoaderCircle size={11} />}{t(status)}</p>}
    {message && <p className="script-library-warning" role="alert">{message}</p>}
    {(error || library.dirty) && <button type="button" disabled={loading || library.saving} onClick={actions.retryLibrary}>
      <RotateCw size={11} />{t('app.script_library_retry')}</button>}
  </div>;
}
