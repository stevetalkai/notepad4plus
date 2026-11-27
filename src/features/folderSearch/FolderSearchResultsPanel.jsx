import { useEffect, useLayoutEffect, useRef } from 'react';
import { CircleX, Copy, LoaderCircle, Search, TriangleAlert } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { FolderSearchResultRows } from './FolderSearchResultRows.jsx';
import { FolderSearchProgress } from './FolderSearchProgress.jsx';
import { FolderSearchSkippedFiles } from './FolderSearchSkippedFiles.jsx';
import { folderSearchError } from './folderSearchPresentation.js';
import { folderSearchPanelKey } from './folderSearchPanelKeyboard.js';
import { useFolderSearchPanelDrag } from './useFolderSearchPanelDrag.js';
import './folderSearchResults.css';

export function FolderSearchResultsPanel({ state, actions }) {
  return state.resultsVisible ? <OpenResultsPanel state={state} actions={actions} /> : null;
}

function OpenResultsPanel({ state, actions }) {
  const ref = useRef(null), latest = useRef(actions), shown = useRef(false), lastRequest = useRef(null); latest.current = actions;
  const visible = !state.temporarilyHidden;
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!visible) { dialog.close(); actions.setResultsFocused(false); return; }
    const focus = dialog.ownerDocument.activeElement;
    dialog.show();
    if (lastRequest.current !== state.request) dialog.focus({ preventScroll: true });
    else if (shown.current && focus?.isConnected && !dialog.contains(focus)) focus.focus({ preventScroll: true });
    lastRequest.current = state.request;
    shown.current = true;
    actions.setResultsFocused(dialog.contains(dialog.ownerDocument.activeElement));
  }, [visible, state.request]);
  const drag = useFolderSearchPanelDrag(ref, actions, visible);
  useEffect(() => {
    const window = ref.current.ownerDocument.defaultView;
    const keyboard = event => {
      if (!ref.current.open || !folderSearchPanelKey(event, ref.current)) return;
      event.preventDefault(); event.stopPropagation(); latest.current.closeResults();
    };
    window.addEventListener('keydown', keyboard, true);
    return () => { window.removeEventListener('keydown', keyboard, true); latest.current.setResultsFocused(false); };
  }, []);
  const result = state.update?.result, error = folderSearchError(state.error), path = state.resultScope?.path ?? '';
  return <dialog ref={ref} className="app-dialog folder-search-results-panel" tabIndex={-1} aria-modal="false"
    aria-labelledby="folder-search-results-title" onCancel={event => { event.preventDefault(); actions.closeResults(); }}
    onFocusCapture={() => actions.setResultsFocused(true)} onBlurCapture={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) actions.setResultsFocused(false);
    }} onPointerDownCapture={event => {
      if (!event.target.closest('button, input, textarea, select')) ref.current.focus({ preventScroll: true });
      actions.setResultsFocused(true);
    }}>
    <header className="folder-search-results-header" {...drag}>
      <span className="folder-search-results-badge"><Search size={15} aria-hidden="true" /></span>
      <div><h2 id="folder-search-results-title" title={state.request?.query}>{state.request?.query}</h2>
        <p title={path}>{path}</p>
        {result ? <div className="folder-search-results-statistics">
          <span className={result.totalMatches ? 'has-matches' : ''}>{t('app.workspace_search_matches_placeholder', { count: result.totalMatches })}</span>
          <span>{t('app.workspace_search_in_files_placeholder', { count: result.fileCount })}</span>
          {result.isTruncated && <span className="folder-search-result-warning">{t('app.folder_search_incomplete')}</span>}
          {result.skippedFileCount > 0 && <span className="folder-search-result-warning">{t('app.folder_search_skipped_count', { count: result.skippedFileCount })}</span>}
          <span>{result.elapsedSeconds.toFixed(2)}s</span>
        </div> : state.running && <span>{t('app.workspace_searching')}</span>}
      </div>
      <button type="button" onClick={actions.closeResults} aria-label={t('app.dismiss_dialog')} title={`${t('app.close')} · Esc`}><CircleX size={16} /></button>
    </header>
    {error && <div className="folder-search-results-error" role="alert">{error}</div>}
    {result?.fileCount > 0 ? <FolderSearchResultRows state={state} actions={actions} />
      : <div className="folder-search-results-empty">
        {state.running ? <><LoaderCircle size={22} className="workspace-spinning" aria-hidden="true" /><span>{t('app.workspace_searching')}</span></>
          : result && <><Search size={28} aria-hidden="true" /><span>{t('app.workspace_search_no_matches')}</span>
            {result.isTruncated && <div><TriangleAlert size={10} aria-hidden="true" />{t('app.workspace_search_truncated_empty_hint')}</div>}</>}
      </div>}
    <FolderSearchProgress state={state} actions={actions} />
    <FolderSearchSkippedFiles key={state.request?.query + ':' + state.resultScope?.directoryId} result={result} />
    <footer className="folder-search-results-footer">
      {result && <><Copy size={11} aria-hidden="true" /><span>{t('app.workspace_search_in_files_placeholder', { count: result.fileCount })}</span>
        {result.skippedFileCount > 0 && <span>{t('app.folder_search_skipped_count', { count: result.skippedFileCount })}</span>}</>}
      <button type="button" onClick={actions.closeResults}>{t('app.close')}</button>
    </footer>
  </dialog>;
}
