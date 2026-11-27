// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/json/search.js。
// 除本来源说明外，保留原模块内容。

import {
  formatJSONPath,
  nodeDisplayValue,
} from "./document.js";

export const JSONSearchScope = Object.freeze({
  all: "all",
  key: "key",
  path: "path",
  value: "value",
});

export function searchJSONNodes(document, query, scope = JSONSearchScope.all, limit = 200) {
  const needle = String(query || "").trim().toLocaleLowerCase();
  if (!document || !needle) {
    return [];
  }

  const results = [];
  for (const node of document.nodes) {
    const fields = searchableFields(node);
    const match = bestFieldMatch(fields, needle, scope);
    if (!match) {
      continue;
    }
    results.push({
      node,
      field: match.field,
      score: match.score,
      path: fields.path,
      preview: fields.value,
    });
  }

  results.sort((left, right) =>
    right.score - left.score
    || left.node.depth - right.node.depth
    || left.node.startOffset - right.node.startOffset
  );
  return results.slice(0, Math.max(1, limit));
}

function searchableFields(node) {
  return {
    key: node.key === null ? "" : String(node.key),
    path: formatJSONPath(node.path),
    value: node.children.length === 0 ? nodeDisplayValue(node, 240) : "",
  };
}

function bestFieldMatch(fields, needle, scope) {
  const fieldNames = scope === JSONSearchScope.all
    ? ["key", "path", "value"]
    : [scope];
  let best = null;

  for (const field of fieldNames) {
    const haystack = String(fields[field] || "").toLocaleLowerCase();
    const index = haystack.indexOf(needle);
    if (index < 0) {
      continue;
    }
    let score = field === "key" ? 300 : field === "path" ? 200 : 100;
    if (haystack === needle) score += 80;
    else if (index === 0) score += 40;
    score -= Math.min(30, haystack.length - needle.length);
    if (!best || score > best.score) {
      best = { field, score };
    }
  }
  return best;
}
