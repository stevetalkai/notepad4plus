import { CaseSensitive, FileSearch, ListOrdered, Space, WholeWord } from 'lucide-react';
import { Popover } from '../../components/Popover.jsx';
import { t } from '../../i18n/zh-Hans.js';
import { getLocale } from '../../i18n/localeStore.js';
import './DocumentStatistics.css';

const rows = [
  ['characters', 'app.stat_characters', CaseSensitive],
  ['charactersNoSpaces', 'app.stat_chars_no_spaces', Space],
  ['words', 'app.stat_words', WholeWord],
  ['lines', 'app.stat_lines', ListOrdered],
];

export function DocumentStatistics({ statistics, disabled = false }) {
  const number = (value) => value == null ? '—' : value.toLocaleString(getLocale());
  return <Popover className="document-statistics" disabled={disabled}
    label={<><CaseSensitive size={12} aria-hidden="true" />{t('app.character_count', { count: number(statistics.characters) })}</>}>
    {() => <section aria-label={t('app.document_stats')}>
      <div className="document-statistics-heading"><FileSearch size={13} aria-hidden="true" /><span>{t('app.document_stats')}</span></div>
      <dl className="document-statistics-rows">
        {rows.map(([field, key, Icon]) => <div className="document-statistics-row" key={field}>
          <dt><Icon size={12} aria-hidden="true" /><span>{t(key)}</span></dt>
          <dd>{number(statistics[field])}</dd>
        </div>)}
      </dl>
    </section>}
  </Popover>;
}
