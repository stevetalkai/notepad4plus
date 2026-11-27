import { useState } from 'react';
import { copyableNodeValue } from './core/document.js';
import { imagePreviewURLForJSONNode } from './core/valuePreview.js';
import { jsonNodeLabel } from './JSONColumnList.jsx';
import { JSONColumnResizeHandle } from './JSONColumnResizeHandle.jsx';
import { JSON_VALUE_PREVIEW_DEFAULT_WIDTH } from './useJSONColumnResize.js';

const defaultCopyNodeValue = (node, document) => copyableNodeValue(node, document.format);
export function JSONValuePreview({ node, document, localization, resize, copyNodeValue = defaultCopyNodeValue }) {
  const imageURL = imagePreviewURLForJSONNode(node), [failedImageURL, setFailedImageURL] = useState(null);
  const value = copyNodeValue(node, document), showsImage = imageURL && failedImageURL !== imageURL;
  const width = resize.widthFor('value-preview', JSON_VALUE_PREVIEW_DEFAULT_WIDTH);
  return <div className="json-explorer-column json-explorer-value-preview" data-json-preview-id={node.id}
    style={{ '--json-column-width': `${width}px` }}>
    <div className="json-explorer-column-title">{jsonNodeLabel(node, localization.root)}</div>
    <div className={`json-explorer-value-preview-body${showsImage ? ' is-image' : ''}`}>
      {showsImage ? <img src={imageURL} alt={jsonNodeLabel(node, localization.root)} title={String(node.value)}
        referrerPolicy="no-referrer" draggable={false} onError={() => setFailedImageURL(imageURL)} />
        : <pre>{node.type === 'string' && value === '' ? '""' : value}</pre>}
    </div>
    <JSONColumnResizeHandle columnKey="value-preview" width={width} localization={localization} resize={resize} />
  </div>;
}
