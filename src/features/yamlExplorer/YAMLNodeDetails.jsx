import { ExplorerTypeBadge } from '../jsonExplorer/ExplorerNodeDetails.jsx';
import { formatYAMLPath, yamlNodeDisplayValue } from './core/document.js';

export function YAMLNodeDetails({ node, localization }) {
  const metadata = [
    node.yaml?.tag && { key: 'tag', label: localization.tag, value: node.yaml.tag },
    node.yaml?.anchor && { key: 'anchor', label: localization.anchor, value: node.yaml.anchor },
    node.yaml?.alias && { key: 'alias', label: localization.alias, value: node.yaml.alias },
    ...(node.yaml?.comments ?? []).map((comment, index) => ({ key: `comment-${index}`, label: localization.comments, value: `# ${comment}` })),
  ].filter(Boolean);
  return <aside className="json-explorer-details">
    <div className="json-explorer-detail-main"><ExplorerTypeBadge type={node.type} value={node.value} localization={localization} />
      <code>{formatYAMLPath(node.path)}</code>
      <span>{node.children.length ? localization.children(node.children.length) : yamlNodeDisplayValue(node, 400)}</span>
    </div>
    {metadata.length > 0 && <div className="yaml-explorer-metadata">{metadata.map(item =>
      <span key={item.key} title={item.label}><strong>{item.label}</strong><code>{item.value}</code></span>)}
    </div>}
  </aside>;
}
