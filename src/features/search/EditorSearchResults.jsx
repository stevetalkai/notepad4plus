import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Copy, X } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { useLocale } from '../../i18n/useLocale.js';
import { useSearchResultsResize } from './searchResultsResize.js';
import { SEARCH_RESULT_ROW_HEIGHT, searchResultWindow, searchResultPreview, searchResultsText, searchResultAtTextOffset } from './searchResultsPresentation.js';
import './searchResults.css';

export function EditorSearchResults({ state, actions }) {
  return state.results ? <OpenSearchResults state={state} actions={actions} /> : null;
}

function OpenSearchResults({ state, actions }) {
  const ref = useRef(null), textArea = useRef(null);
  const resize = useSearchResultsResize(ref);
  const [view, setView] = useState('list');
  const results = state.results, matches = results.matches;
  const disabled = !!state.busy || !!state.disabled;
  const selectAll = () => { textArea.current?.focus(); textArea.current?.select(); };
  useEffect(() => { if (view === 'text') textArea.current?.focus(); }, [view]);
  return <section ref={ref} className="editor-search-results" aria-labelledby="editor-search-results-title">
    <div className={`search-results-resize ${resize.dragging ? 'is-dragging' : ''}`} role="separator"
      aria-label={t('app.search_results_current_file')} aria-orientation="horizontal" tabIndex={0}
      aria-valuemin={Math.round(resize.min)} aria-valuemax={Math.round(resize.max)} aria-valuenow={Math.round(resize.height)}
      onPointerDown={resize.onPointerDown} onDoubleClick={resize.onDoubleClick} onKeyDown={resize.onKeyDown}><span /></div>
    <div className="search-results-panel" style={{ height: resize.height }}>
      <header className="search-results-heading">
        <h2 id="editor-search-results-title">{t('app.search_results_current_file')}</h2>
        <span className="search-results-count">{t('app.placeholder_results', { count: results.totalMatches })}</span>
        {results.isTruncated && <span className="search-results-truncated">{t('app.showing_first_placeholder_only', { count: matches.length })}</span>}
        <div className="search-results-view" role="group" aria-label={t('app.result_view')}>
          <button aria-pressed={view === 'list'} onClick={() => setView('list')}>{t('app.list')}</button>
          <button aria-pressed={view === 'text'} onClick={() => setView('text')}>{t('app.text_2')}</button>
        </div><span className="search-results-heading-spacer" />
        {view === 'text' && <button className="search-results-select-all" disabled={!matches.length}
          title={t('app.search_select_all_help')} onClick={selectAll}>{t('app.select_all')}</button>}
        <button className="search-results-pill search-results-copy" disabled={!matches.length || disabled}
          title={t('app.copy_all_search_results')} onClick={actions.copyAll}><Copy size={12} />{t('app.copy_all')}</button>
        <button className="search-results-pill search-results-extract" disabled={!matches.length || disabled}
          title={t('app.extract_matching_lines_to_new_tab')} onClick={actions.extractResults}><ArrowUpRight size={12} />{t('app.extract_to_new_tab')}</button>
        <button className="search-results-close" onClick={actions.closeResults} aria-label={t('app.close_search_results')} title={t('app.close_search_results')}><X size={12} /></button>
      </header>
      {!matches.length ? <div className="search-results-empty"><strong>{t('app.no_matches_in_current_file_2')}</strong>
        <span>{t('app.update_the_keyword_then_click_find_in_current_file_to_search_again')}</span></div>
        : view === 'list' ? <SearchResultList matches={matches} selectedId={state.selectedId} disabled={disabled} actions={actions} />
          : <SearchResultText refForText={textArea} results={results} disabled={disabled} actions={actions} />}
    </div>
  </section>;
}

function SearchResultList({ matches, selectedId, disabled, actions }) {
  const ref = useRef(null);
  const [scrollTop, setScrollTop] = useState(0), [viewportHeight, setViewportHeight] = useState(180);
  useEffect(() => {
    const node = ref.current, window = node.ownerDocument.defaultView;
    const resize = () => { setViewportHeight(node.clientHeight); setScrollTop(node.scrollTop); };
    const observer = window.ResizeObserver ? new window.ResizeObserver(resize) : null;
    observer?.observe(node); resize();
    return () => observer?.disconnect();
  }, []);
  useEffect(() => { ref.current.scrollTop = 0; setScrollTop(0); }, [matches]);
  useLayoutEffect(() => {
    const index = matches.findIndex(match => match.id === selectedId), node = ref.current;
    if (index < 0 || !node) return;
    const top = index * SEARCH_RESULT_ROW_HEIGHT;
    if (top < node.scrollTop) node.scrollTop = top;
    else if (top + SEARCH_RESULT_ROW_HEIGHT > node.scrollTop + node.clientHeight) node.scrollTop = top + SEARCH_RESULT_ROW_HEIGHT - node.clientHeight;
    setScrollTop(node.scrollTop);
  }, [selectedId, matches]);
  const { first, end } = searchResultWindow(matches.length, scrollTop, viewportHeight);
  const select = match => { if (!disabled) actions.selectResult(match); };
  return <div ref={ref} className="search-results-list" tabIndex={0} aria-label={t('app.search_results_current_file')}
    onScroll={event => setScrollTop(event.currentTarget.scrollTop)} onKeyDown={event => {
      if (event.nativeEvent?.isComposing || event.isComposing || disabled || event.target !== event.currentTarget) return;
      const index = matches.findIndex(match => match.id === selectedId);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const next = index < 0 ? event.key === 'ArrowDown' ? 0 : matches.length - 1
          : Math.max(0, Math.min(matches.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
        event.preventDefault(); select(matches[next]);
      } else if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault(); select(matches[event.key === 'Home' ? 0 : matches.length - 1]);
      } else if (event.key === 'Enter') { event.preventDefault(); select(matches[Math.max(0, index)]); }
    }}>
    <div className="search-results-list-content" style={{ height: matches.length * SEARCH_RESULT_ROW_HEIGHT }}>
      {matches.slice(first, end).map((match, offset) => <SearchResultRow key={match.id} match={match} selected={match.id === selectedId}
        top={(first + offset) * SEARCH_RESULT_ROW_HEIGHT} disabled={disabled} actions={actions} />)}
    </div>
  </div>;
}

function SearchResultRow({ match, selected, top, disabled, actions }) {
  const preview = searchResultPreview(match);
  const select = () => { if (!disabled) actions.selectResult(match); };
  return <div className={`search-results-row ${selected ? 'is-selected' : ''}`} style={{ top }} onClick={event => {
    const selection = event.currentTarget.ownerDocument.getSelection();
    if (!selection?.isCollapsed && event.currentTarget.contains(selection.anchorNode)) return;
    select();
  }}>
    <span className="search-results-line">{t('app.line_placeholder', { line: match.lineNumber })}</span>
    <div className="search-results-row-content">
      <div className="search-results-preview" title={match.lineText}>{preview.before}{preview.match && <mark>{preview.match}</mark>}{preview.after}</div>
      <div className="search-results-row-tools"><span>{t('app.col_placeholder', { start: match.startColumn, end: Math.max(match.startColumn, match.endColumn - 1) })}</span>
        <button disabled={disabled} onClick={event => { event.stopPropagation(); select(); }}>{t('app.locate')}</button>
        <button disabled={disabled} onClick={event => { event.stopPropagation(); actions.copyResult(match); }}>{t('app.copy_line')}</button>
      </div>
    </div>
  </div>;
}

function SearchResultText({ refForText, results, disabled, actions }) {
  const locale = useLocale();
  const text = useMemo(() => searchResultsText(results, t), [results, locale]);
  return <textarea ref={refForText} className="search-results-text" value={text} readOnly spellCheck={false} wrap="off"
    aria-label={t('app.search_results_current_file')} onDoubleClick={event => {
      const match = searchResultAtTextOffset(text, event.currentTarget.selectionStart, results.matches);
      if (match && !disabled) actions.selectResult(match);
    }} />;
}
