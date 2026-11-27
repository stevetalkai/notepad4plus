import { useLayoutEffect, useRef } from 'react';
import { ChevronDown, ChevronRight, Search, SlidersHorizontal, Replace } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { FolderSearchFilters } from './FolderSearchFilters.jsx';
import { FolderReplaceControls } from '../folderReplace/FolderReplaceControls.jsx';
import { folderSearchError } from './folderSearchPresentation.js';
import './folderSearchSidebar.css';

export function FolderSearchSidebar({ state, actions, folderReplace, busy = false }) {
  const query = useRef(null), handledFocus = useRef(0);
  useLayoutEffect(() => {
    if (!state.expanded || !state.focusRequest || handledFocus.current === state.focusRequest) return;
    handledFocus.current = state.focusRequest; query.current?.focus();
  }, [state.expanded, state.focusRequest]);
  const error = folderSearchError(state.error);
  const multi = state.mode !== 'standard';
  const path = state.scope?.path ?? state.root?.path ?? '';
  const Chevron = state.expanded ? ChevronDown : ChevronRight;
  return <section className="folder-search-sidebar">
    <button type="button" className="folder-search-section-toggle" disabled={busy} aria-expanded={state.expanded}
      aria-controls="folder-search-sidebar-form" onClick={() => actions.setExpanded(!state.expanded)}>
      <Chevron size={11} aria-hidden="true" /><Search size={12} aria-hidden="true" /><span>{t('app.workspace_search')}</span>
    </button>
    {state.expanded && <div id="folder-search-sidebar-form" className="folder-search-sidebar-form">
      <fieldset className="folder-search-inputs" disabled={busy}>
      <div className="folder-search-scope"><span>{t('app.folder_search_scope')}</span><div title={path}>{path}</div>
        <button type="button" onClick={actions.chooseFolder}>{t('app.open_folder')}…</button>
        {(state.scope || (state.root?.detached && actions.workspaceStore.capture())) && <button type="button" disabled={state.disabled} onClick={actions.entireWorkspace}>{t('app.folder_search_entire_workspace')}</button>}
      </div>
      <form className="folder-search-query" onSubmit={event => { event.preventDefault(); actions.start(); }}>
        <input ref={query} value={state.query} onChange={event => actions.setQuery(event.target.value)}
          aria-label={t('app.workspace_search')} placeholder={t('app.enter_keyword_or_regex')} autoComplete="off"
          spellCheck={false} onKeyDown={event => {
            if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.isComposing || event.keyCode === 229)) event.preventDefault();
          }} />
        <button type="submit" disabled={!state.query || state.disabled || state.starting} aria-label={t('app.workspace_search')}
          title={t(state.disabled ? 'app.no_workspace_open' : 'app.workspace_search')}><Search size={11} aria-hidden="true" /></button>
      </form>
      <div className="folder-search-options">
        <Option label="Aa" titleKey="app.workspace_search_match_case_tooltip" selected={state.matchCase}
          onClick={() => actions.setMatchCase(!state.matchCase)} />
        <Option label="AND-L" titleKey="app.workspace_search_multi_keyword_line_tooltip" selected={state.mode === 'multiKeywordLine'}
          onClick={() => actions.selectMode(state.mode === 'multiKeywordLine' ? 'standard' : 'multiKeywordLine')} />
        <Option label="AND-P" titleKey="app.workspace_search_multi_keyword_paragraph_tooltip" selected={state.mode === 'multiKeywordParagraph'}
          onClick={() => actions.selectMode(state.mode === 'multiKeywordParagraph' ? 'standard' : 'multiKeywordParagraph')} />
        <Option label="W" titleKey="app.workspace_search_whole_word_tooltip" selected={state.wholeWord} disabled={multi}
          onClick={() => actions.setWholeWord(!state.wholeWord)} />
        <Option label=".*" titleKey="app.workspace_search_regex_tooltip" selected={state.isRegex} disabled={multi}
          onClick={() => actions.setRegex(!state.isRegex)} />
        <button className="folder-search-filters-toggle" type="button" aria-pressed={state.filtersExpanded}
          onClick={() => actions.setFiltersExpanded(!state.filtersExpanded)} title={t('app.workspace_search_filters')}>
          <SlidersHorizontal size={10} aria-hidden="true" />{t('app.workspace_search_filters')}</button>
        {!state.root?.detached && folderReplace && <button type="button" className="folder-search-option"
          aria-label={t('app.workspace_toggle_replace')} title={t('app.workspace_toggle_replace')}
          aria-expanded={folderReplace.expanded} aria-controls="folder-replace-controls"
          onClick={() => folderReplace.store.setExpanded(!folderReplace.expanded)}>
          {folderReplace.expanded ? <ChevronDown size={10} aria-hidden="true" /> : <Replace size={10} aria-hidden="true" />}
        </button>}
      </div>
      {state.filtersExpanded && <FolderSearchFilters state={state} actions={actions} disabled={busy} />}
      </fieldset>
      {!state.root?.detached && folderReplace?.expanded && <div id="folder-replace-controls"><FolderReplaceControls state={folderReplace} actions={folderReplace.store} /></div>}
      {error && <div className="folder-search-error" role="alert">{error}</div>}
    </div>}
  </section>;
}

function Option({ label, titleKey, selected, disabled, onClick }) {
  const title = t(titleKey);
  return <button className="folder-search-option" type="button" aria-label={title} title={title}
    aria-pressed={!!selected} disabled={disabled} onClick={onClick}>{label}</button>;
}
