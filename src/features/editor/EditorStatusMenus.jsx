import { monaco } from './runtime.js';
import { languageOptions, languageDisplayName, monacoLanguageId } from './languageCatalog.js';
import { Popover } from '../../components/Popover.jsx';
import { t } from '../../i18n/zh-Hans.js';

const registered = new Set(monaco.languages.getLanguages().map(({ id }) => id));

export function LanguageMenu({ active, statistics, busy, onAction }) {
  const selected = statistics.preferredLanguage ?? null;
  const choose = (close, language) => { close(); onAction('language', active.id, { language }); };
  return <Popover className="language-menu" label={languageDisplayName(statistics.requestedLanguage ?? statistics.language ?? 'plaintext')} disabled={busy || !active}>
    {(close) => <div role="menu" aria-label={t('app.language_menu')}>
      <p className="menu-section">{t('app.language_menu')}</p>
      {statistics.large && <p className="menu-hint">{t('app.language_large_hint')}</p>}
      <button role="menuitemradio" aria-checked={selected === null} onClick={() => choose(close, null)}>{t('app.language_automatic')}</button>
      {languageOptions.filter(([id]) => registered.has(monacoLanguageId(id))).map(([id, label]) => <button role="menuitemradio" aria-checked={selected === id}
        key={id} onClick={() => choose(close, id)}>{label}</button>)}
    </div>}
  </Popover>;
}

export function IndentationMenu({ active, statistics, busy, onAction }) {
  const choose = (close, action, options) => { close(); onAction(action, active.id, options); };
  return <Popover label={t('app.indentation_spaces', { count: statistics.tabSize ?? 4 })} disabled={busy || !active}>
    {(close) => <div role="menu" aria-label={t('app.indentation_menu')}>
      <p className="menu-section">{t('app.indentation_menu')}</p>
      {[2, 4, 6, 8].map((size) => <button role="menuitemradio" aria-checked={statistics.tabSize === size} key={size}
        onClick={() => choose(close, 'indent-size', { size })}>{t('app.indentation_spaces', { count: size })}</button>)}
      <p className="menu-section">{t('app.indentation_convert')}</p>
      <p className="menu-hint">{t('app.indentation_hint')}</p>
      {['spaces-to-tabs', 'tabs-to-spaces'].map((id) => <button role="menuitem" key={id}
        onClick={() => choose(close, id)}>{t(`app.${id.replaceAll('-', '_')}`)}</button>)}
    </div>}
  </Popover>;
}
