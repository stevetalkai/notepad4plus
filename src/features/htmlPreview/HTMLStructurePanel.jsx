// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/HTMLStructurePanel.jsx.
import { useMemo } from "react";
import { buildHTMLStructure } from "./htmlStructure.js";

export function HTMLStructurePanel({ localization, onClose, onReveal, source }) {
  const roots = useMemo(() => buildHTMLStructure(source), [source]);
  const items = useMemo(() => flattenStructure(roots), [roots]);

  return (
    <nav className="html-structure-panel" aria-label={localization.title}>
      <div className="html-structure-header">
        <strong>{localization.title}</strong>
        <button
          type="button"
          aria-label={localization.close}
          title={localization.close}
          onClick={onClose}
        >
          ×
        </button>
      </div>
      {items.length > 0 ? (
        <div className="html-structure-list">
          {items.map(({ node, depth }) => (
            <button
              key={node.id}
              type="button"
              className="html-structure-item"
              style={{ paddingLeft: `${10 + Math.min(depth, 8) * 13}px` }}
              title={`${node.label} · ${localization.line(node.line)}`}
              onClick={() => onReveal?.(node)}
            >
              <span className="html-structure-branch" aria-hidden="true">
                {depth > 0 ? "└" : ""}
              </span>
              <code>{node.label}</code>
              <small>{node.line}</small>
            </button>
          ))}
        </div>
      ) : (
        <p className="html-structure-empty">{localization.empty}</p>
      )}
    </nav>
  );
}

function flattenStructure(nodes, depth = 0) {
  return nodes.flatMap(node => [
    { node, depth },
    ...flattenStructure(node.children || [], depth + 1),
  ]);
}
