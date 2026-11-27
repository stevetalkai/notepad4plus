import { ExplorerTypeBadge } from './ExplorerNodeDetails.jsx';

export function JSONRelatedValues({ related, busy, copiedAction, localization, actions, disabled }) {
  if (!related) return null;
  return <div className="json-explorer-related" aria-busy={busy}>
    <div className="json-explorer-related-heading"><strong>{localization.relatedTitle}</strong><code>{related.pattern}</code></div>
    <div className="json-explorer-related-summary">{localization.relatedSummary({ total: related.totalCount,
      present: related.presentCount, missing: related.missingCount, unique: related.uniqueCount })}</div>
    <div className="json-explorer-related-types"><span>{localization.types}</span>
      {Object.entries(related.typeCounts).map(([type, count]) => <ExplorerTypeBadge key={type} type={type} count={count}
        localization={localization} variant="outline" />)}</div>
    <div className="json-explorer-related-samples">{related.samples.map(sample => <button type="button"
      data-json-node-id={sample.node.id} key={sample.node.id} disabled={disabled || busy}
      onClick={() => actions.selectNode(sample.node)}>
      <span className={`json-explorer-type-dot type-${sample.type}`} aria-hidden="true" />{sample.value}
    </button>)}
      {related.samples.length > 0 && <span className="json-explorer-related-sample-count">
        {localization.sampleCount({ shown: related.samples.length, total: related.uniqueCount })}</span>}
      <button type="button" className="json-explorer-related-copy" disabled={disabled || busy}
        onClick={() => { void actions.copyRelatedValues(); }}>
        {copiedAction === 'related-values' ? localization.copied : localization.copyRelatedValues({
          count: related.copyValues.length, limited: related.uniqueCount > related.copyValues.length })}</button>
    </div>
  </div>;
}
