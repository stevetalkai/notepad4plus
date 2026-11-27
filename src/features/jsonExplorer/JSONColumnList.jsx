import { useLayoutEffect, useRef, useState } from 'react';
import { nodeDisplayValue } from './core/document.js';
import { ExplorerTypeBadge } from './ExplorerNodeDetails.jsx';

const ROW_HEIGHT = 29, OVERSCAN = 6;
export function jsonNodeLabel(node, rootLabel) {
  return node.key === null ? rootLabel : typeof node.key === 'number' ? `[${node.key}]` : String(node.key);
}

export function JSONColumnList({ nodes, selectedId, localization, disabled, onSelectNode, onContextMenu,
  displayNodeValue = nodeDisplayValue }) {
  const ref = useRef(null), [viewport, setViewport] = useState({ top: 0, height: 240 });
  useLayoutEffect(() => {
    const element = ref.current;
    const update = () => setViewport({ top: element.scrollTop, height: element.clientHeight || 240 });
    update(); const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    observer?.observe(element); return () => observer?.disconnect();
  }, []);
  useLayoutEffect(() => {
    const element = ref.current, index = nodes.findIndex(node => node.id === selectedId);
    if (index < 0) return;
    const top = index * ROW_HEIGHT, bottom = top + ROW_HEIGHT;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (bottom > element.scrollTop + element.clientHeight) element.scrollTop = Math.max(0, bottom - element.clientHeight);
    setViewport({ top: element.scrollTop, height: element.clientHeight || 240 });
  }, [nodes, selectedId]);
  const first = Math.max(0, Math.floor(viewport.top / ROW_HEIGHT) - OVERSCAN);
  const end = Math.min(nodes.length, Math.ceil((viewport.top + viewport.height) / ROW_HEIGHT) + OVERSCAN);
  return <div className="json-explorer-column-list" role="listbox" aria-label={localization.title} ref={ref}
    onScroll={event => setViewport({ top: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight || 240 })}>
    <div className="json-explorer-column-space" style={{ height: nodes.length * ROW_HEIGHT }}>
      {nodes.slice(first, end).map((node, index) => <button type="button" role="option" key={node.id}
        aria-selected={selectedId === node.id} disabled={disabled} data-json-node-id={node.id}
        className={`json-explorer-node${selectedId === node.id ? ' is-selected' : ''}`}
        style={{ top: (first + index) * ROW_HEIGHT, height: ROW_HEIGHT }}
        onClick={() => onSelectNode(node)} onContextMenu={event => onContextMenu(event, node)}>
        <ExplorerTypeBadge type={node.type} value={node.value} localization={localization} variant="node" />
        <span className="json-explorer-node-key">{jsonNodeLabel(node, localization.root)}</span>
        <span className={`json-explorer-node-value type-${node.type}`}>{displayNodeValue(node)}</span>
        {node.children.length > 0 && <span className="json-explorer-node-arrow" aria-hidden="true">›</span>}
      </button>)}
    </div>
  </div>;
}
