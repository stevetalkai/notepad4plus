import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Search, FileText, X, ArrowDown, ArrowUp, CornerDownLeft } from 'lucide-react';
import { t, errorMessage } from '../../i18n/zh-Hans.js';
import { useDialogDrag } from '../dialogs/useDialogDrag.js';
import { useWorkspaceLocator } from './useWorkspaceLocator.js';
import { openIndexedWorkspaceDocument } from './openIndexedWorkspaceDocument.js';
import './workspaceLocator.css';

const ROW_HEIGHT = 44;

export function WorkspaceLocatorDialog({ dialog, finish }) {
  const { workspace, session } = dialog;
  const ref = useRef(null), input = useRef(null), list = useRef(null);
  const cancelled = useRef(false), openingRef = useRef(false);
  const lifetime = useRef(0);
  const root = useRef(workspace.capture()).current;
  const drag = useDialogDrag(ref);
  const locator = useWorkspaceLocator(workspace);
  const current = useSyncExternalStore(workspace.subscribe, workspace.getSnapshot, workspace.getSnapshot);
  const [selected, select] = useState(0), [scrollTop, setScrollTop] = useState(0);
  const [opening, setOpening] = useState(false), [openError, setOpenError] = useState(null);
  const index = current.index;
  const changed = !workspace.isCurrent(root);
  const dismiss = () => { cancelled.current = true; lifetime.current++; finish('cancel'); };
  useEffect(() => {
    cancelled.current = false;
    ref.current.showModal(); input.current.focus();
    return () => { cancelled.current = true; lifetime.current++; };
  }, []);
  useEffect(() => { select(0); setOpenError(null); if (list.current) list.current.scrollTop = 0; }, [locator.query]);
  useEffect(() => {
    if (!locator.loading) select(previous => Math.min(previous, Math.max(0, locator.entries.length - 1)));
  }, [locator.loading, locator.entries.length]);
  const selection = Math.max(0, Math.min(selected, locator.entries.length - 1));
  useLayoutEffect(() => {
    const node = list.current;
    if (!node) return;
    const top = selection * ROW_HEIGHT;
    if (top < node.scrollTop) node.scrollTop = top;
    else if (top + ROW_HEIGHT > node.scrollTop + node.clientHeight) node.scrollTop = top + ROW_HEIGHT - node.clientHeight;
    setScrollTop(node.scrollTop);
  }, [selection, locator.entries.length]);
  const open = async file => {
    if (!file || openingRef.current || changed) return;
    const ticket = lifetime.current;
    const isCancelled = () => cancelled.current || ticket !== lifetime.current;
    openingRef.current = true; setOpening(true); setOpenError(null);
    try {
      const result = await openIndexedWorkspaceDocument({ session, workspace, file, expectedRoot: root,
        isCancelled });
      if (isCancelled()) return;
      if (result.errors.length) throw result.errors[0];
      if (result.opened) { dialog.onOpened?.(); finish('opened'); }
    } catch (error) { if (!isCancelled()) setOpenError(error); }
    finally { openingRef.current = false; if (!cancelled.current) setOpening(false); }
  };
  const down = async () => {
    if (opening) return;
    if (selection < locator.entries.length - 1) select(selection + 1);
    else if (locator.hasMore && !locator.loading) {
      const count = locator.entries.length, generation = locator.generation;
      const result = await locator.store.loadMore();
      if (result && !cancelled.current && locator.store.getSnapshot().generation === generation) select(count);
    }
  };
  const loading = locator.loading || index?.loading || index?.isScanning;
  const first = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 4);
  const end = Math.min(locator.entries.length, first + Math.ceil(380 / ROW_HEIGHT) + 8);
  const error = openError ?? locator.error ?? index?.error;
  return <dialog ref={ref} className="app-dialog workspace-locator-dialog" aria-labelledby="workspace-locator-title"
    onCancel={event => { event.preventDefault(); dismiss(); }} onClick={event => {
      if (event.target !== ref.current) return;
      const bounds = ref.current.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dismiss();
    }}>
    <div className="workspace-locator-heading" {...drag}>
      <Search size={20} /><div><h2 id="workspace-locator-title">{t('app.workspace_file_locator_title')}</h2>
        <p>{t(index?.isTruncated ? 'app.workspace_file_locator_subtitle_partial' : 'app.workspace_file_locator_subtitle',
          { count: index?.limit ?? 50000 })}</p></div>
      {locator.total > 0 && <span className="workspace-locator-count">{t('app.placeholder_count_files', { count: locator.total })}</span>}
      <button aria-label={t('app.dismiss_dialog')} onClick={dismiss}><X size={16} /></button>
    </div>
    <div className="workspace-locator-search"><Search size={14} />
      <input ref={input} value={locator.query} placeholder={t('app.workspace_file_locator_placeholder')}
        aria-label={t('app.workspace_file_locator_placeholder')} autoComplete="off" spellCheck={false}
        aria-controls="workspace-locator-results" aria-activedescendant={locator.entries[selection] ? `workspace-locator-file-${selection}` : undefined}
        disabled={opening || changed} onChange={event => locator.store.setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent?.isComposing || event.isComposing || !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
          event.preventDefault(); event.stopPropagation();
          if (event.key === 'ArrowDown') void down();
          else if (event.key === 'ArrowUp') select(Math.max(0, selection - 1));
          else void open(locator.entries[selection]);
        }} />
      {locator.query && <button aria-label={t('app.clear')} disabled={opening || changed}
        onClick={() => { locator.store.setQuery(''); input.current.focus(); }}><X size={13} /></button>}
    </div>
    {error && <div className="workspace-locator-notice" role="alert">{errorMessage(error)}
      {!changed && <button disabled={loading || opening} onClick={() => locator.store.retry()}>{t('app.folder_tree_retry')}</button>}</div>}
    {current.watchWarning && <div className="workspace-locator-notice" role="alert">{t('app.workspace_watch_failed')}</div>}
    {!!current.scanErrors?.length && <div className="workspace-locator-notice" role="alert">
      {t('app.workspace_index_failed')} {current.scanErrors.map(errorMessage).join('\n')}
      <button disabled={loading || opening || changed} onClick={() => locator.store.retry()}>{t('app.folder_tree_retry')}</button></div>}
    {index?.isTruncated && <div className="workspace-locator-notice">{t('app.workspace_index_limit_notice', { count: index.limit })}</div>}
    {loading && <div className="workspace-locator-progress" role="status">{t('app.workspace_index_loading')}</div>}
    {locator.entries.length ? <div ref={list} id="workspace-locator-results" role="listbox" aria-label={t('app.workspace_file_locator_title')}
      className="workspace-locator-results" style={{ height: Math.min(locator.entries.length * ROW_HEIGHT, 380) }}
      onScroll={event => setScrollTop(event.currentTarget.scrollTop)}>
      <div className="workspace-locator-content" style={{ height: locator.entries.length * ROW_HEIGHT }}>
        {locator.entries.slice(first, end).map((file, offset) => {
          const position = first + offset;
          return <button key={file.id} id={`workspace-locator-file-${position}`} role="option" aria-selected={position === selection}
            tabIndex={-1} disabled={opening || changed} title={file.path} style={{ top: position * ROW_HEIGHT }}
            onMouseMove={() => select(position)} onClick={() => { select(position); void open(file); }}>
            <FileText size={16} /><span><strong>{file.name}</strong>
              <small>{file.relativePath.slice(0, -file.name.length).replace(/[\\/]+$/, '') || '\u00a0'}</small></span>
          </button>;
        })}
      </div>
    </div> : !loading && !error && !current.scanErrors?.length && <div className="workspace-locator-empty"><Search size={26} />
      <p>{t(locator.query.trim() ? 'app.workspace_file_locator_empty' : 'app.workspace_file_locator_no_files')}</p></div>}
    {locator.hasMore && <button className="workspace-locator-more" disabled={loading || opening || changed}
      onClick={() => locator.store.loadMore()}>{t('app.folder_tree_load_more')}</button>}
    <div className="workspace-locator-footer"><span><ArrowUp size={11} /><ArrowDown size={11} />{t('app.select')}</span>
      <span><CornerDownLeft size={12} />{t('app.open')}</span><span>Esc {t('app.close')}</span>
      {opening && <span role="status">{t('app.workspace_loading')}</span>}</div>
  </dialog>;
}
