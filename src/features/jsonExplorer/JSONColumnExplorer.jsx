import { useCallback, useEffect, useRef, useState } from 'react';
import { t, errorMessage } from '../../i18n/zh-Hans.js';
import { moveColumnSelection } from './core/columns.js';
import { JSONContextMenuAction } from './core/contextMenu.js';
import { jsonExplorerLocalization } from './jsonExplorerLocalization.js';
import { ReadonlyColumnBrowser } from './ReadonlyColumnBrowser.jsx';
import { ExplorerNodeDetails } from './ExplorerNodeDetails.jsx';
import { JSONValuePreview } from './JSONValuePreview.jsx';
import { JSONExplorerContextMenu } from './JSONExplorerContextMenu.jsx';
import { useJSONColumnResize } from './useJSONColumnResize.js';
import { installJSONExplorerClipboard } from './jsonExplorerClipboard.js';
import { JSONSearchToolbar } from './JSONSearchToolbar.jsx';
import { JSONSearchResults } from './JSONSearchResults.jsx';
import { resolveJSONViewRoot } from './JSONSearchController.js';
import './jsonExplorer.css';
import './jsonAdvanced.css';

export function JSONColumnExplorer({ state, actions, disabled = false }) {
  const localization = jsonExplorerLocalization(), host = useRef(null), resize = useJSONColumnResize();
  const [menu, setMenu] = useState(null), closeMenu = useCallback(() => setMenu(null), []);
  useEffect(() => { closeMenu(); }, [state.document, state.documentId, closeMenu]);
  useEffect(() => installJSONExplorerClipboard(host.current, actions.platform, actions.fail), [actions, state.status]);
  const document = state.document, selected = document?.nodesById.get(state.selectedId) ?? document?.root;
  const ready = state.status === 'ready';
  const canReveal = ready && !disabled;
  const viewRoot = resolveJSONViewRoot(document, state.selectedId, state.search.viewRootPathKey);
  const contextMenu = (event, node) => {
    if (!ready) return;
    event.preventDefault(); event.stopPropagation(); setMenu({ nodeId: node.id, x: event.clientX, y: event.clientY });
  };
  if (state.status === 'large') return <JSONExplorerMessage title={localization.largeTitle} detail={localization.largeBody} />;
  if (state.status === 'error') return <JSONExplorerMessage title={localization.invalidTitle} detail={state.error?.message}
    error action={localization.locateError} onAction={actions.revealError} disabled={disabled} />;
  if (!document || !selected) return <JSONExplorerMessage title={t('app.workspace_loading')} loading />;
  const copies = [[JSONContextMenuAction.copyKey, localization.copyKey, selected.key === null],
    [JSONContextMenuAction.copyValue, localization.copyValue], [JSONContextMenuAction.copyJSONPath, localization.copyJSONPath],
    [JSONContextMenuAction.copyJSONPointer, localization.copyJSONPointer, selected.path.length === 0]];
  return <section className="json-explorer" data-json-explorer aria-label={localization.title} tabIndex={0} ref={host}
    onKeyDown={event => {
      if (event.isComposing || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey
        || event.target?.closest?.('input,select,textarea,[role="separator"]')) return;
      const direction = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }[event.key];
      if (!direction || !canReveal) return;
      event.preventDefault(); event.stopPropagation();
      const node = moveColumnSelection(document, selected.id, direction, viewRoot?.id);
      if (node && node.id !== selected.id) actions.selectNode(node);
    }}>
    <JSONSearchToolbar document={document} viewRoot={viewRoot} search={state.search} localization={localization}
      actions={actions} disabled={!canReveal} />
    <JSONSearchResults search={state.search} localization={localization} actions={actions} disabled={!canReveal} />
    <ReadonlyColumnBrowser document={document} selectedId={selected.id} viewRootId={viewRoot?.id}
      localization={localization} resize={resize} disabled={!canReveal}
      onSelectNode={actions.selectNode} onContextMenu={contextMenu}
      trailingContent={selected.children.length === 0 ? <JSONValuePreview node={selected} document={document} localization={localization} resize={resize} /> : null} />
    <ExplorerNodeDetails node={selected} localization={localization} state={state} actions={actions} disabled={!canReveal} />
    <footer className="json-explorer-footer"><div className="json-explorer-copy-actions">{copies.map(([action, label, disabled]) =>
      <button type="button" key={action} disabled={disabled || !ready} onClick={() => { void actions.copy(action); }}>
        {state.copiedAction === action ? localization.copied : label}</button>)}</div></footer>
    {state.copyError && <p className="json-explorer-copy-error" role="alert">{errorMessage(state.copyError)}</p>}
    {menu && <JSONExplorerContextMenu menu={menu} document={document} localization={localization} actions={actions} close={closeMenu} disabled={disabled} />}
  </section>;
}

function JSONExplorerMessage({ title, detail, action, onAction, error = false, loading = false, disabled = false }) {
  return <section className={`json-explorer json-explorer-message${error ? ' tone-error' : ''}${loading ? ' json-explorer-loading' : ''}`}
    role={error ? 'alert' : 'status'}>
    <div className="json-explorer-message-icon" aria-hidden="true">{error ? '!' : '{ }'}</div>
    <strong>{title}</strong>{detail && <p>{detail}</p>}{action && <button type="button" onClick={onAction} disabled={disabled}>{action}</button>}
  </section>;
}
