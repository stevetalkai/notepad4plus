import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FileText } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { FOLDER_RESULT_ROW_HEIGHT, folderResultRows, folderResultWindow } from './folderSearchPresentation.js';

export function FolderSearchResultRows({ state, actions }) {
  const host = useRef(null), prefix = useId(), [selected, setSelected] = useState(null);
  const [viewport, setViewport] = useState({ scrollTop: 0, height: 350 });
  const { rows, headers } = useMemo(() => folderResultRows(state.update.fileGroups), [state.update.fileGroups]);
  const visible = folderResultWindow(rows, headers, viewport.scrollTop, viewport.height);
  useLayoutEffect(() => {
    const node = host.current, window = node.ownerDocument.defaultView;
    const measure = () => setViewport({ scrollTop: node.scrollTop, height: node.clientHeight });
    const observer = window.ResizeObserver ? new window.ResizeObserver(measure) : null;
    observer?.observe(node); measure(); return () => observer?.disconnect();
  }, []);
  useLayoutEffect(() => { setSelected(null); host.current.scrollTop = 0; }, [state.request]);
  const select = row => { setSelected(row.id); actions.selectResult(row.group, row.match); };
  const selectedId = rows.some(row => row.id === selected) ? selected : state.selectedId;
  return <div ref={host} className="folder-search-result-list" role="listbox" aria-label={t('app.workspace_search')}
    tabIndex={0} aria-activedescendant={rows.slice(visible.first, visible.end).some(row => row.id === selectedId)
      ? `${prefix}-${selectedId}` : undefined}
    onScroll={event => setViewport({ scrollTop: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight })}
    onKeyDown={event => {
      if (event.isComposing || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'Enter') {
        const row = rows.find(item => item.kind === 'match' && item.id === selectedId);
        if (row) { event.preventDefault(); event.stopPropagation(); select(row); } return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const matches = rows.filter(row => row.kind === 'match');
      const index = matches.findIndex(row => row.id === selectedId);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? matches.length - 1
        : Math.min(matches.length - 1, Math.max(0, index + (event.key === 'ArrowDown' ? 1 : -1)));
      const row = matches[next]; if (!row) return;
      setSelected(row.id);
      const top = rows.indexOf(row) * FOLDER_RESULT_ROW_HEIGHT;
      if (top < host.current.scrollTop + FOLDER_RESULT_ROW_HEIGHT) host.current.scrollTop = Math.max(0, top - FOLDER_RESULT_ROW_HEIGHT);
      else if (top + FOLDER_RESULT_ROW_HEIGHT > host.current.scrollTop + host.current.clientHeight) {
        host.current.scrollTop = top + FOLDER_RESULT_ROW_HEIGHT - host.current.clientHeight;
      }
      setViewport({ scrollTop: host.current.scrollTop, height: host.current.clientHeight });
    }}>
    <div className="folder-search-result-list-content" style={{ height: visible.height }}>
      {rows.slice(visible.first, visible.end).map((row, index) => row.kind === 'header'
        ? <FileHeader key={row.id} group={row.group} style={{ top: (visible.first + index) * FOLDER_RESULT_ROW_HEIGHT }} />
        : <button key={row.id} id={`${prefix}-${row.id}`} type="button" role="option" aria-selected={row.id === selectedId}
          tabIndex={-1} className="folder-search-result-row" style={{ top: (visible.first + index) * FOLDER_RESULT_ROW_HEIGHT }}
          title={`${row.group.relativePath}:${row.match.lineNumber}`} onClick={() => { host.current.focus({ preventScroll: true }); select(row); }}>
          <span>{row.match.lineNumber}</span><code>{row.match.lineText}</code>
        </button>)}
      {visible.headerIndex !== null && <FileHeader group={rows[visible.headerIndex].group} pinned style={{ top: visible.headerTop }} />}
    </div>
  </div>;
}

function FileHeader({ group, style, pinned }) {
  return <div className={`folder-search-result-file${pinned ? ' is-pinned' : ''}`} style={style} title={group.relativePath}
    aria-hidden={pinned ? 'true' : undefined}><FileText size={11} aria-hidden="true" /><strong>{group.fileName}</strong>
    <span>({group.matches.length})</span></div>;
}
