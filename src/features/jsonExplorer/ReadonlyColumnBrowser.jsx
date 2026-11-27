import { useLayoutEffect, useMemo, useRef } from 'react';
import { columnsForSelection } from './core/columns.js';
import { JSONColumnList, jsonNodeLabel } from './JSONColumnList.jsx';
import { JSONColumnResizeHandle } from './JSONColumnResizeHandle.jsx';

export function ReadonlyColumnBrowser({ document, selectedId, viewRootId, localization, resize, disabled,
  onSelectNode, onContextMenu, trailingContent, displayNodeValue }) {
  const ref = useRef(null), columns = useMemo(() => columnsForSelection(document, selectedId, viewRootId), [document, selectedId, viewRootId]);
  useLayoutEffect(() => {
    const host = ref.current;
    const target = document.nodesById.get(selectedId);
    if (!target) return;
    // Keep the newly-opened child or value column visible without moving focus.
    const column = host.lastElementChild;
    if (column && column.offsetLeft + column.offsetWidth > host.scrollLeft + host.clientWidth) {
      host.scrollLeft = Math.max(0, column.offsetLeft + column.offsetWidth - host.clientWidth);
    }
  }, [document, selectedId]);
  return <div className="json-explorer-columns readonly-column-browser" role="group" aria-label={localization.title} ref={ref}>
    {columns.map(column => {
      const key = column.parent.id, width = resize.widthFor(key);
      return <div className="json-explorer-column" key={key} style={{ '--json-column-width': `${width}px` }}>
        <div className="json-explorer-column-title">{jsonNodeLabel(column.parent, localization.root)}</div>
        <JSONColumnList nodes={column.nodes} selectedId={column.selectedId} localization={localization} disabled={disabled}
          onSelectNode={onSelectNode} onContextMenu={onContextMenu} displayNodeValue={displayNodeValue} />
        <JSONColumnResizeHandle columnKey={key} width={width} localization={localization} resize={resize} />
      </div>;
    })}
    {trailingContent}
  </div>;
}
