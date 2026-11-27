import { t, errorMessage } from '../../i18n/zh-Hans.js';

export function AnnotationPanelNotice({ loading, opening, error, warning, saving, onRetry }) {
  if (error) return <div className="annotation-panel-notice annotation-panel-error" role="alert">{errorMessage(error)}</div>;
  if (warning) return <div className="annotation-panel-notice annotation-panel-error" role="alert">
    {errorMessage(warning)} <button onClick={onRetry} disabled={loading || saving || opening}>{t('app.annotations_retry')}</button>
  </div>;
  if (!loading && !opening) return null;
  return <div className="annotation-panel-notice" role="status">
    {t(opening ? 'app.annotations_opening' : 'app.annotations_loading')}
  </div>;
}
