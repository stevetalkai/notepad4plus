// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/json/relatedValues.js。
// 除本来源说明外，保留原模块内容。

import {
  copyableNodeValue,
  formatJSONPath,
  nodeDisplayValue,
} from "./document.js";

const MISSING = Symbol("missing-related-value");
export const RELATED_VALUES_COPY_LIMIT = 1000;

export function inspectRelatedValues(document, selectedNode, sampleLimit = 8) {
  if (!canInspectRelatedValues(document, selectedNode)) {
    return null;
  }

  let candidates = [document.root];
  for (const segment of selectedNode.path) {
    if (typeof segment === "number") {
      candidates = candidates.flatMap(candidate => {
        if (candidate === MISSING) return [MISSING];
        if (candidate.type !== "array" || candidate.children.length === 0) {
          return [MISSING];
        }
        return candidate.children;
      });
      continue;
    }

    candidates = candidates.map(candidate => {
      if (candidate === MISSING || candidate.type !== "object") {
        return MISSING;
      }
      return findLastChildWithKey(candidate, segment) || MISSING;
    });
  }

  const nodes = candidates.filter(candidate => candidate !== MISSING);
  const missingCount = candidates.length - nodes.length;
  const typeCounts = countBy(nodes, node => node.type);
  const uniqueValues = uniqueRelatedValues(nodes, document.format);
  return {
    pattern: formatRelatedPath(selectedNode.path),
    totalCount: candidates.length,
    presentCount: nodes.length,
    missingCount,
    nullCount: typeCounts.null || 0,
    typeCounts,
    uniqueCount: uniqueValues.length,
    samples: uniqueValues.slice(0, Math.max(1, sampleLimit)),
    copyValues: uniqueValues
      .slice(0, RELATED_VALUES_COPY_LIMIT)
      .map(item => item.copyValue),
  };
}

function canInspectRelatedValues(document, selectedNode) {
  return Boolean(
    document?.root
    && selectedNode?.children?.length === 0
    && selectedNode.path.some(segment => typeof segment === "number")
  );
}

function findLastChildWithKey(node, key) {
  for (let index = node.children.length - 1; index >= 0; index -= 1) {
    if (node.children[index].key === key) {
      return node.children[index];
    }
  }
  return null;
}

function uniqueRelatedValues(nodes, format) {
  const seen = new Set();
  const result = [];
  for (const node of nodes) {
    const copyValue = copyableNodeValue(node, format);
    const identity = `${node.type}:${copyValue}`;
    if (seen.has(identity)) {
      continue;
    }
    seen.add(identity);
    result.push({
      node,
      value: nodeDisplayValue(node, 100),
      type: node.type,
      copyValue,
    });
  }
  return result;
}

function countBy(values, keyForValue) {
  const counts = Object.create(null);
  for (const value of values) {
    const key = keyForValue(value);
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

function formatRelatedPath(path) {
  return path.reduce((result, segment) => {
    if (typeof segment === "number") {
      return `${result}[*]`;
    }
    if (/^[A-Za-z_$][A-Za-z0-9_$]*$/u.test(segment)) {
      return `${result}.${segment}`;
    }
    return `${result}[${JSON.stringify(segment)}]`;
  }, "$");
}
