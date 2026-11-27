import { t } from '../../i18n/zh-Hans.js';
import { ExplorerTypeBadge } from './ExplorerNodeDetails.jsx';

export function JSONSearchResults({ search, localization, actions, disabled }) {
  if (!search.open || !search.query.trim()) return null;
  return <div className="json-explorer-search-results" aria-busy={search.busy}>
    <div className="json-explorer-search-summary" role="status">{search.busy ? t('app.workspace_loading')
      : search.results.length ? localization.resultCount(search.results.length) : localization.noSearchResults}</div>
    {search.results.map(result => <button type="button" className="json-explorer-search-result"
      data-json-node-id={result.node.id} key={result.node.id} disabled={disabled || search.busy}
      onClick={() => actions.selectSearchResult(result)}>
      <span>{result.path}</span><small>{result.preview || <ExplorerTypeBadge type={result.node.type} localization={localization} />}</small>
    </button>)}
  </div>;
}
