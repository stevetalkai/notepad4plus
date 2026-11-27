import { useCallback, useEffect, useRef, useState } from 'react';
import { t, errorMessage } from '../../i18n/zh-Hans.js';
import { moveColumnSelection } from '../jsonExplorer/core/columns.js';
import { ReadonlyColumnBrowser } from '../jsonExplorer/ReadonlyColumnBrowser.jsx';
import { JSONValuePreview } from '../jsonExplorer/JSONValuePreview.jsx';
import { JSONExplorerContextMenu } from '../jsonExplorer/JSONExplorerContextMenu.jsx';
import { JSONSearchToolbar } from '../jsonExplorer/JSONSearchToolbar.jsx';
import { JSONSearchResults } from '../jsonExplorer/JSONSearchResults.jsx';
import { resolveJSONViewRoot } from '../jsonExplorer/JSONSearchController.js';
import { useJSONColumnResize } from '../jsonExplorer/useJSONColumnResize.js';
import { installJSONExplorerClipboard } from '../jsonExplorer/jsonExplorerClipboard.js';
import { copyableYAMLNodeValue, yamlNodeDisplayValue } from './core/document.js';
import { YAMLContextMenuAction, yamlContextMenuDescriptor } from './core/contextMenu.js';
import { YAMLNodeDetails } from './YAMLNodeDetails.jsx';
import { yamlExplorerLocalization } from './yamlExplorerLocalization.js';
import '../jsonExplorer/jsonExplorer.css';
import '../jsonExplorer/jsonAdvanced.css';
import './yamlExplorer.css';

export function YAMLColumnExplorer({ state, actions, disabled = false }) {
  const localization = yamlExplorerLocalization(), host = useRef(null), resize = useJSONColumnResize();
  const [menu, setMenu] = useState(null), closeMenu = useCallback(() => setMenu(null), []);
  useEffect(() => { closeMenu(); }, [state.document, state.documentId, closeMenu]);
  useEffect(() => installJSONExplorerClipboard(host.current, actions.platform, actions.fail), [actions, state.status]);
  const document = state.document, selected = document?.nodesById.get(state.selectedId) ?? document?.root;
  const ready = state.status === 'ready', canReveal = ready && !disabled;
  const viewRoot = resolveJSONViewRoot(document, state.selectedId, state.search.viewRootPathKey);
  const contextMenu = (event, node) => {
    if (!ready) return;
    event.preventDefault(); event.stopPropagation(); setMenu({ nodeId: node.id, x: event.clientX, y: event.clientY });
  };
  if (state.status === 'large') return <YAMLExplorerMessage title={localization.largeTitle} detail={localization.largeBody} />;
  if (state.status === 'error') return <YAMLExplorerMessage title={localization.invalidTitle} detail={state.error?.message}
    error action={localization.locateError} onAction={actions.revealError} disabled={disabled} />;
  if (!document || !selected) return <YAMLExplorerMessage title={t('app.workspace_loading')} loading />;
  const copies = [[YAMLContextMenuAction.copyKey, localization.copyKey, selected.key === null],
    [YAMLContextMenuAction.copyValue, localization.copyValue], [YAMLContextMenuAction.copyPath, localization.copyJSONPath]];
  const selector = state.documents.length > 1 ? <label className="yaml-explorer-document-selector" title={localization.document}>
    <span aria-hidden="true">#</span><select value={state.documentIndex} aria-label={localization.document} disabled={!canReveal}
      onChange={event => actions.selectDocument(Number(event.target.value))}>
      {state.documents.map((item, index) => <option key={item.documentIndex} value={index}>
        {localization.documentOption(index + 1, state.documents.length)}</option>)}
    </select>
  </label> : null;
  return <section className="json-explorer yaml-explorer" data-json-explorer data-yaml-explorer aria-label={localization.title}
    tabIndex={0} ref={host} onKeyDown={event => {
      if (event.isComposing || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey
        || event.target?.closest?.('input,select,textarea,[role="separator"]')) return;
      const direction = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }[event.key];
      if (!direction || !canReveal) return;
      event.preventDefault(); event.stopPropagation();
      const node = moveColumnSelection(document, selected.id, direction, viewRoot?.id);
      if (node && node.id !== selected.id) actions.selectNode(node);
    }}>
    <JSONSearchToolbar document={document} viewRoot={viewRoot} search={state.search} localization={localization}
      actions={actions} disabled={!canReveal} toolbarContent={selector} />
    <JSONSearchResults search={state.search} localization={localization} actions={actions} disabled={!canReveal} />
    <ReadonlyColumnBrowser document={document} selectedId={selected.id} viewRootId={viewRoot?.id} localization={localization}
      resize={resize} disabled={!canReveal} onSelectNode={actions.selectNode} onContextMenu={contextMenu} displayNodeValue={yamlNodeDisplayValue}
      trailingContent={selected.children.length === 0 ? <JSONValuePreview node={selected} document={document} localization={localization}
        resize={resize} copyNodeValue={copyableYAMLNodeValue} /> : null} />
    <YAMLNodeDetails node={selected} localization={localization} />
    <footer className="json-explorer-footer"><div className="json-explorer-copy-actions">{copies.map(([action, label, unavailable]) =>
      <button type="button" key={action} disabled={unavailable || !ready} onClick={() => { void actions.copy(action); }}>
        {state.copiedAction === action ? localization.copied : label}</button>)}</div></footer>
    {state.copyError && <p className="json-explorer-copy-error" role="alert">{errorMessage(state.copyError)}</p>}
    {menu && <JSONExplorerContextMenu menu={menu} document={document} localization={localization} actions={actions} close={closeMenu}
      disabled={disabled} descriptorForNode={yamlContextMenuDescriptor} showPointer={false} />}
  </section>;
}

function YAMLExplorerMessage({ title, detail, action, onAction, error = false, loading = false, disabled = false }) {
  return <section className={`json-explorer yaml-explorer json-explorer-message${error ? ' tone-error' : ''}${loading ? ' json-explorer-loading' : ''}`}
    role={error ? 'alert' : 'status'}>
    <div className="json-explorer-message-icon" aria-hidden="true">{error ? '!' : 'YAML'}</div>
    <strong>{title}</strong>{detail && <p>{detail}</p>}{action && <button type="button" onClick={onAction} disabled={disabled}>{action}</button>}
  </section>;
}
