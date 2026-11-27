import { useRef, useState } from 'react';
import { ChevronDown, FilePlus2, Search, Settings } from 'lucide-react';
import { Popover } from '../../components/Popover.jsx';
import { PackIcon } from '../icons/PackIcon.jsx';
import { t } from '../../i18n/zh-Hans.js';
import { getLocale } from '../../i18n/localeStore.js';
import { filterSnippets } from './snippetVariables.js';
import './snippets.css';

export function SnippetMenu({ store, onInsert, onManage, disabled = false, iconPackId, target }) {
  const [query, setQuery] = useState('');
  const captured = useRef(undefined);
  const filtered = filterSnippets(store.snippets, query, getLocale());
  const height = !store.snippets.length ? 180 : !filtered.length ? 172 : Math.min(120 + filtered.length * 54, 356);
  return <div className="snippet-menu-wrapper" onClickCapture={event => {
    const summary = event.target.closest?.('summary');
    if (!disabled && summary && !summary.parentElement.open) captured.current = target;
  }} onToggleCapture={event => {
    if (event.target.tagName !== 'DETAILS') return;
    if (event.target.open) {
      if (captured.current === undefined) captured.current = target;
    } else { captured.current = undefined; setQuery(''); }
  }}>
    <Popover className="snippet-menu" disabled={disabled} label={<span className="snippet-menu-trigger" title={t('app.snippets')}>
      <PackIcon iconKey="snippets" packId={iconPackId} size={22} symbolSize={14} Fallback={FilePlus2} />
      <span>{t('app.snippets')}</span><ChevronDown size={8} aria-hidden="true" />
    </span>}>
      {close => <div className="snippet-menu-content" style={{ height }}>
        <label className="snippet-search"><Search size={12} aria-hidden="true" />
          <input type="search" value={query} placeholder={t('app.search_snippets')} aria-label={t('app.search_snippets')}
            onChange={event => setQuery(event.target.value)} />
        </label>
        {!filtered.length ? <div className="snippet-menu-empty">
          {!store.snippets.length ? <><FilePlus2 size={22} aria-hidden="true" /><strong>{t('app.no_snippets_title')}</strong>
            <button type="button" className="snippet-empty-add" onClick={() => { close(); onManage?.(); }}>{t('app.no_snippets_open_settings')}</button></>
            : <><Search size={18} aria-hidden="true" /><span>{t('app.no_results')}</span>
              <button type="button" onClick={() => setQuery('')}>{t('app.clear_search')}</button></>}
        </div> : <>
          <div className="snippet-insert-rows" role="menu" aria-label={t('app.insert_snippet')}>
            {filtered.map(snippet => <button type="button" className="snippet-insert-row" key={snippet.id} role="menuitem"
              disabled={disabled} onClick={() => {
                if (disabled) return;
                const insertionTarget = captured.current;
                close(); onInsert(snippet, insertionTarget);
              }}>
              <FilePlus2 className="snippet-insert-icon" size={13} aria-hidden="true" />
              <span className="snippet-insert-text"><span className="snippet-row-name">{snippet.name}</span>
                {snippet.prefix && <span className="snippet-row-prefix">{snippet.prefix}</span>}
              </span>
            </button>)}
          </div>
          <div className="snippet-menu-footer"><button type="button" onClick={() => { close(); onManage?.(); }}>
            <Settings size={10} aria-hidden="true" />{t('app.manage_snippets')}
          </button></div>
        </>}
      </div>}
    </Popover>
  </div>;
}
