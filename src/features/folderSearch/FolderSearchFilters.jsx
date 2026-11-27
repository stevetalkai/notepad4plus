import { CircleX, FileSearch, Slash, Scan } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { FolderSearchExtensions } from './FolderSearchExtensions.jsx';

export function FolderSearchFilters({ state, actions, disabled = false }) {
  return <div className="folder-search-filters">
    <div className="folder-search-filter-heading"><Scan size={10} aria-hidden="true" />
      <strong>{t('app.workspace_search_filters')}</strong><span>{t('app.folder_search_disk_scope')}</span></div>
    <label className="folder-search-hidden"><input type="checkbox" checked={state.includeHiddenFiles}
      onChange={event => actions.setIncludeHiddenFiles(event.target.checked)} />{t('app.folder_search_include_hidden')}</label>
    <label className="folder-search-exclusions"><span>{t('app.folder_search_excluded_directories')}</span>
      <input value={state.excludedDirectoryNames} onChange={event => actions.setExcludedDirectoryNames(event.target.value)}
        placeholder={t('app.folder_search_excluded_hint')} spellCheck={false} /></label>
    <p className="folder-search-size-hint">{t('app.folder_search_size_limit')}</p>
    <FolderSearchExtensions state={state} actions={actions} disabled={disabled} />
    <FilterField Icon={Slash} value={state.globPattern} onChange={actions.setGlobPattern} invalid={!state.globValid}
      titleKey="app.batch_glob_filter_placeholder" />
    {!state.globValid && <span className="folder-search-filter-invalid" role="status">{t('app.batch_glob_invalid_pattern')}</span>}
    <FilterField Icon={FileSearch} value={state.fileNameKeywords} onChange={actions.setFileNameKeywords}
      titleKey="app.batch_file_name_keywords_placeholder" />
  </div>;
}

function FilterField({ Icon, value, onChange, titleKey, invalid }) {
  return <label className={`folder-search-filter-field${invalid ? ' is-invalid' : ''}`}>
    <Icon size={11} aria-hidden="true" /><input aria-label={t(titleKey)} placeholder={t(titleKey)} value={value}
      onChange={event => onChange(event.target.value)} aria-invalid={!!invalid} autoComplete="off" spellCheck={false} />
    {!!value && <button type="button" aria-label={t('app.clear')} onClick={() => onChange('')}><CircleX size={10} /></button>}
  </label>;
}
