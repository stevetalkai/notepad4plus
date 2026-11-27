import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Folder } from 'lucide-react';
import { DocumentIcon } from '../../components/DocumentIcon.jsx';
import { t } from '../../i18n/zh-Hans.js';
import { PackIcon } from '../icons/PackIcon.jsx';
import { WorkspaceDirectoryFooter } from './WorkspaceDirectoryFooter.jsx';
import { WorkspaceNodeMenu } from './WorkspaceNodeMenu.jsx';
import { WorkspaceRenameInput } from './WorkspaceRenameInput.jsx';
import { useWorkspaceRename } from './useWorkspaceRename.js';
import { workspaceRows, workspaceTreeKey, workspaceRowWindow, workspaceRowInteractive, WORKSPACE_ROW_HEIGHT } from './workspaceRows.js';
import './workspace.css';

export function WorkspaceTree({ workspace, activePath, busy, onOpen, baseline, onAction }) {
  const tree = useRef(null);
  const revealedToken = useRef(null);
  const rows = useMemo(() => workspaceRows(workspace), [workspace.root, workspace.directories, workspace.expanded]);
  const [selectedId, select] = useState(null);
  const [menu, setMenu] = useState(null);
  const [viewport, setViewport] = useState({ scrollTop: 0, height: 400 });
  const rootId = workspace.root?.id;
  const closeMenu = (restoreFocus = true) => { setMenu(null); if (restoreFocus) tree.current?.focus({ preventScroll: true }); };
  useEffect(() => {
    if (busy || menu && (!rows.some(row => row.id === menu.nodeId)
      || !workspace.store.isCurrent(menu.root) || workspace.store.getNode(menu.nodeId) !== menu.node
      || workspace.store.treeGeneration !== menu.treeGeneration)) setMenu(null);
  }, [busy, rows, menu]);
  const openMenu = (row, x, y) => {
    if (busy || row?.kind !== 'node') { setMenu(null); return; }
    select(row.id); setMenu({ nodeId: row.id, node: workspace.store.getNode(row.id), root: workspace.store.capture(),
      treeGeneration: workspace.store.treeGeneration, isDirectory: row.isDirectory, x, y });
  };
  useLayoutEffect(() => {
    const node = tree.current;
    const measure = () => setViewport({ scrollTop: node.scrollTop, height: node.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(node); measure();
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => { tree.current.scrollTop = 0; select(null); }, [rootId]);
  useEffect(() => {
    if (!rows.some(row => row.id === selectedId)) {
      select(rows.find(row => row.id === workspace.revealRequest?.nodeId)?.id
        ?? rows.find(row => row.kind === 'node' && row.path === activePath)?.id ?? rows.find(workspaceRowInteractive)?.id ?? null);
    }
  }, [rows, selectedId, activePath, workspace.revealRequest]);
  const reveal = id => {
    const index = rows.findIndex(row => row.id === id);
    if (index < 0) return;
    const node = tree.current;
    const top = index * WORKSPACE_ROW_HEIGHT + parseFloat(getComputedStyle(node).paddingTop);
    if (top < node.scrollTop) node.scrollTop = top;
    else if (top + WORKSPACE_ROW_HEIGHT > node.scrollTop + node.clientHeight) {
      node.scrollTop = top + WORKSPACE_ROW_HEIGHT - node.clientHeight;
    }
    setViewport({ scrollTop: node.scrollTop, height: node.clientHeight });
  };
  // New rows must not move a user's scroll position. Only a new selection does.
  useLayoutEffect(() => { reveal(selectedId); }, [selectedId]);
  useLayoutEffect(() => {
    const request = workspace.revealRequest;
    if (!request || request.token === revealedToken.current || !rows.some(row => row.id === request.nodeId)) return;
    revealedToken.current = request.token;
    select(request.nodeId); reveal(request.nodeId); tree.current.focus({ preventScroll: true });
  }, [workspace.revealRequest?.token, rows]);
  const activate = row => {
    if (busy || !workspaceRowInteractive(row)) return;
    select(row.id); tree.current.focus({ preventScroll: true });
    if (row.kind === 'node' && !row.isDirectory) onOpen(row.id);
    else {
      const root = workspace.store.capture();
      const count = workspace.directories[row.directoryId]?.entries.length ?? 0;
      const task = row.kind === 'more' ? workspace.store.loadMore(row.directoryId)
        : row.kind === 'error' ? workspace.store.retry(row.directoryId) : workspace.store.toggleDirectory(row.id);
      // Directory errors stay beside the directory with a retry action.
      Promise.resolve(task).then(result => {
        if (row.kind !== 'more' || !workspace.store.isCurrent(root)) return;
        const next = result?.entries[count] ?? result?.entries.at(-1);
        if (next) select(next.id);
      }).catch(() => {});
    }
  };
  const window = workspaceRowWindow(rows.length, viewport.scrollTop, viewport.height);
  const rendered = rows.slice(window.first, window.end);
  const rename = useWorkspaceRename({ workspace, rendered, busy, onAction,
    restoreFocus: () => tree.current?.focus({ preventScroll: true }) });
  return <><div ref={tree} role="tree" tabIndex={0} className="workspace-tree" aria-label={t('app.workspace')}
    aria-activedescendant={rendered.some(row => row.id === selectedId) ? `workspace-row-${selectedId}` : undefined} aria-disabled={busy}
    onScroll={event => setViewport({ scrollTop: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight })}
    onKeyDown={event => {
      if (busy || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey) {
        event.preventDefault(); event.stopPropagation();
        const rect = tree.current.querySelector('[aria-selected="true"]')?.getBoundingClientRect();
        if (rect) openMenu(rows.find(row => row.id === selectedId), rect.left + 16, rect.bottom);
        return;
      }
      const request = workspaceTreeKey(rows, selectedId, workspace.expanded, event.key);
      if (!request) return;
      event.preventDefault(); event.stopPropagation();
      if (request.type === 'select') { select(request.id); reveal(request.id); }
      else activate(rows.find(row => row.id === request.id));
    }}>
    <div className="workspace-tree-content" style={{ height: window.height }}>
      {rendered.map((row, offset) => {
        const style = { top: (window.first + offset) * WORKSPACE_ROW_HEIGHT };
        const selected = row.id === selectedId;
        if (row.kind !== 'node') return <WorkspaceDirectoryFooter key={row.id} row={row} style={style}
          selected={selected} disabled={busy} onActivate={activate} />;
        const current = !row.isDirectory && row.path === activePath;
        const Chevron = workspace.expanded.has(row.id) ? ChevronDown : ChevronRight;
        const editing = rename.editing?.node.id === row.id;
        const Row = editing ? 'div' : 'button';
        return <Row key={row.id} id={`workspace-row-${row.id}`} role="treeitem" tabIndex={-1}
          aria-level={row.depth + 1} aria-posinset={row.position} aria-setsize={row.siblings}
          aria-expanded={row.isDirectory ? workspace.expanded.has(row.id) : undefined}
          aria-selected={selected} aria-current={current ? 'page' : undefined} disabled={editing ? undefined : busy}
          className={`workspace-tree-row${selected ? ' is-selected' : ''}${current ? ' is-current' : ''}`}
          style={{ ...style, paddingLeft: row.depth * 16 + 5 }} title={row.path} onClick={() => { if (!editing) activate(row); }}
          onContextMenu={event => { event.preventDefault(); event.stopPropagation(); openMenu(row, event.clientX, event.clientY); }}>
          {row.isDirectory ? <Chevron size={10} className="workspace-chevron" /> : <span className="workspace-chevron" />}
          {row.isDirectory ? <PackIcon iconKey="folder" Fallback={Folder} size={14} /> : <DocumentIcon name={row.name} />}
          {editing ? <WorkspaceRenameInput editing={rename.editing} onChange={rename.change}
            onCommit={rename.commit} onCancel={rename.cancel} /> : <span className="workspace-node-name">{row.name}</span>}
          {current && <span className="workspace-current-dot" />}
        </Row>;
      })}
    </div>
  </div>
    {menu && <WorkspaceNodeMenu target={menu} baseline={baseline} onAction={onAction} onDismiss={closeMenu}
      onRename={() => { closeMenu(false); rename.begin(menu); }} />}
  </>;
}
