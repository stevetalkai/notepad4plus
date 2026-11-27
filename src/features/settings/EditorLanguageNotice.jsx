import { t, getLocale, SUPPORTED_LOCALES } from '../../i18n/zh-Hans.js';
import { getEditorLocaleState, hasEditorLocale } from '../editor/editorLocale.js';

export function EditorLanguageNotice() {
  const locale = getLocale();
  const { appliedLocale, loadFailed } = getEditorLocaleState();
  const nextLocale = hasEditorLocale(locale) ? locale : 'en';
  const name = id => SUPPORTED_LOCALES.find(item => item.id === id)?.name ?? 'English';
  return <div className="editor-language-notice" role="status">
    <p>{t('app.editor_language_current', { language: name(appliedLocale) })}</p>
    {!hasEditorLocale(locale) && <p>{t('app.editor_language_unavailable', { language: name(locale) })}</p>}
    {nextLocale !== appliedLocale && <p>{t('app.editor_language_restart')}</p>}
    {loadFailed && <p>{t('app.editor_language_load_failed')}</p>}
  </div>;
}
