import { structuredTypeBadgePresentation } from './core/typeBadge.js';
import { formatJSONPath, nodeDisplayValue } from './core/document.js';
import { JSONRelatedValues } from './JSONRelatedValues.jsx';

export function ExplorerTypeBadge({ type, value, localization, variant = 'solid', count = null }) {
  const badge = structuredTypeBadgePresentation(type, value), name = localization.typeNames[type] ?? type;
  return <span className={`json-explorer-type-badge is-${variant} type-${type}`} aria-label={name} title={name}>
    {badge.tokens.length > 1 ? <span className="json-explorer-type-binary" aria-hidden="true">
      {badge.tokens.map(token => <span key={token} className={token === badge.activeToken ? 'is-active' : ''}>{token}</span>)}
    </span> : <span aria-hidden="true">{badge.tokens[0]}</span>}
    {count !== null && <span className="json-explorer-type-count" aria-hidden="true">{count}</span>}
  </span>;
}

export function ExplorerNodeDetails({ node, localization, state, actions, disabled }) {
  return <aside className="json-explorer-details">
    <div className="json-explorer-detail-main"><ExplorerTypeBadge type={node.type} value={node.value} localization={localization} />
      <code>{formatJSONPath(node.path)}</code>
      <span>{node.children.length ? localization.children(node.children.length) : nodeDisplayValue(node, 400)}</span>
    </div>
    <JSONRelatedValues related={state.relatedValues} busy={state.relatedBusy} copiedAction={state.copiedAction}
      localization={localization} actions={actions} disabled={disabled} />
  </aside>;
}
