// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/yaml/document.js。
// 仅调整共享JSON模块的导入路径，其余保留原内容。

import {
  findNodeAtOffset,
  findNodeByPathOrAncestor,
  formatJSONPath,
} from "../../jsonExplorer/core/document.js";

export async function parseYAMLDocuments(text) {
  const source = String(text ?? "");
  try {
    const parser = await import("yaml");
    const parsedDocuments = parser.parseAllDocuments(source, {
      keepSourceTokens: true,
      prettyErrors: false,
      strict: false,
      uniqueKeys: false,
    });
    const firstError = parsedDocuments
      .flatMap(document => document.errors || [])[0];
    if (firstError) {
      return {
        ok: false,
        documents: [],
        error: normalizeYAMLError(firstError),
      };
    }

    const documentCount = Math.max(1, parsedDocuments.length);
    const documents = (parsedDocuments.length > 0
      ? parsedDocuments
      : [null]
    ).map((document, documentIndex) =>
      buildIndexedDocument({
        document,
        documentCount,
        documentIndex,
        parser,
        source,
      })
    );
    return { ok: true, documents, error: null };
  } catch (error) {
    return {
      ok: false,
      documents: [],
      error: normalizeYAMLError(error),
    };
  }
}

export function copyableYAMLNodeValue(node, document) {
  if (!node) {
    return "";
  }
  if (node.type === "alias") {
    return node.yaml.alias;
  }
  if (
    node.type === "string"
    && !node.yaml.tag
    && !node.yaml.anchor
  ) {
    return String(node.value ?? "");
  }
  if (
    node.type !== "object"
    && node.type !== "array"
    && !node.yaml.tag
    && !node.yaml.anchor
  ) {
    return yamlNodeDisplayValue(node, Number.MAX_SAFE_INTEGER);
  }
  const source = String(document?.source ?? "");
  return source.slice(node.sourceStartOffset, node.endOffset).trimEnd();
}

export function yamlNodeDisplayValue(node, maxLength = 80) {
  if (!node) return "";
  if (node.type === "object") return `{${node.children.length}}`;
  if (node.type === "array") return `[${node.children.length}]`;
  if (node.type === "alias") return node.yaml.alias;
  if (node.type === "string") return truncateText(node.value, maxLength);
  if (node.type === "null") return "null";
  return truncateText(String(node.value), maxLength);
}

export function formatYAMLPath(path) {
  return formatJSONPath(path);
}

export function findYAMLNodeAtOffset(documents, offset) {
  const document = findYAMLDocumentAtOffset(documents, offset);
  if (!document) {
    return { document: null, node: null };
  }
  return {
    document,
    node: findNodeAtOffset(document, offset),
  };
}

export function findYAMLDocumentAtOffset(documents, offset) {
  const values = Array.isArray(documents) ? documents : [];
  if (values.length === 0 || !Number.isInteger(offset)) {
    return null;
  }
  return values.find(document =>
    offset >= document.startOffset && offset <= document.endOffset
  ) || values.reduce((nearest, document) => {
    const distance = offset < document.startOffset
      ? document.startOffset - offset
      : offset - document.endOffset;
    return !nearest || distance < nearest.distance
      ? { document, distance }
      : nearest;
  }, null)?.document || null;
}

export { findNodeByPathOrAncestor };

function buildIndexedDocument({
  document,
  documentCount,
  documentIndex,
  parser,
  source,
}) {
  const documentRange = normalizedRange(document?.range, 0, source.length);
  const root = buildNode({
    yamlNode: document?.contents || null,
    key: null,
    keyNode: null,
    path: [],
    id: `yaml-${documentIndex}-root`,
    depth: 0,
    parser,
    source,
    fallbackRange: documentRange,
    sourceStartOffset: document?.contents?.range?.[0] ?? documentRange.start,
  });
  const nodes = [];
  const nodesById = new Map();
  const nodesByPath = new Map();
  const visit = (node, parentId) => {
    node.parentId = parentId;
    nodes.push(node);
    nodesById.set(node.id, node);
    nodesByPath.set(node.pathKey, node);
    for (const child of node.children) {
      visit(child, node.id);
    }
  };
  visit(root, null);
  return {
    format: "yaml",
    source,
    root,
    nodes,
    nodesById,
    nodesByPath,
    sourceLength: source.length,
    documentIndex,
    documentCount,
    startOffset: documentRange.start,
    endOffset: documentRange.end,
  };
}

function buildNode({
  yamlNode,
  key,
  keyNode,
  path,
  id,
  depth,
  parser,
  source,
  fallbackRange,
  sourceStartOffset,
}) {
  const range = normalizedRange(yamlNode?.range, fallbackRange.start, fallbackRange.end);
  const children = [];
  if (parser.isMap(yamlNode)) {
    yamlNode.items.forEach((pair, index) => {
      const childKey = yamlMapKey(pair.key, source);
      const valueRange = normalizedRange(
        pair.value?.range,
        pair.key?.range?.[1] ?? range.start,
        pair.key?.range?.[2] ?? range.start
      );
      children.push(buildNode({
        yamlNode: pair.value,
        key: childKey,
        keyNode: pair.key,
        path: [...path, childKey],
        id: `${id}.${index}`,
        depth: depth + 1,
        parser,
        source,
        fallbackRange: valueRange,
        sourceStartOffset: pairValueSourceStart(pair, valueRange.start),
      }));
    });
  } else if (parser.isSeq(yamlNode)) {
    yamlNode.items.forEach((item, index) => {
      const itemRange = normalizedRange(item?.range, range.start, range.start);
      children.push(buildNode({
        yamlNode: item,
        key: index,
        keyNode: null,
        path: [...path, index],
        id: `${id}.${index}`,
        depth: depth + 1,
        parser,
        source,
        fallbackRange: itemRange,
        sourceStartOffset: itemRange.start,
      }));
    });
  }

  const type = yamlNodeType(yamlNode, parser);
  const keyRange = normalizedOptionalRange(keyNode?.range);
  return {
    id,
    key,
    path,
    pathKey: JSON.stringify(path),
    depth,
    type,
    value: yamlNodeValue(yamlNode, type, children, parser),
    children,
    parentId: null,
    startOffset: range.start,
    endOffset: range.end,
    extentStartOffset: keyRange ? Math.min(keyRange.start, range.start) : range.start,
    keyStartOffset: keyRange?.start,
    keyEndOffset: keyRange?.valueEnd,
    sourceStartOffset: Math.max(0, Math.min(range.end, sourceStartOffset ?? range.start)),
    yaml: {
      tag: String(yamlNode?.tag || ""),
      anchor: yamlNode?.anchor ? `&${yamlNode.anchor}` : "",
      alias: parser.isAlias(yamlNode) ? `*${yamlNode.source}` : "",
      comments: yamlComments(keyNode, yamlNode),
    },
  };
}

function yamlNodeType(node, parser) {
  if (parser.isMap(node)) return "object";
  if (parser.isSeq(node)) return "array";
  if (parser.isAlias(node)) return "alias";
  if (!node || node.value === null) return "null";
  if (parser.isScalar(node)) {
    return typeof node.value;
  }
  return "string";
}

function yamlNodeValue(node, type, children, parser) {
  if (type === "object") {
    const value = Object.create(null);
    for (const child of children) {
      value[String(child.key)] = child.value;
    }
    return value;
  }
  if (type === "array") {
    return children.map(child => child.value);
  }
  if (type === "alias") {
    return `*${node.source}`;
  }
  if (!node || node.value === null) {
    return null;
  }
  return parser.isScalar(node) ? node.value : String(node);
}

function yamlMapKey(node, source) {
  if (!node) {
    return "";
  }
  if (Object.prototype.hasOwnProperty.call(node, "value") && node.value !== null) {
    return String(node.value);
  }
  const range = normalizedOptionalRange(node.range);
  if (range) {
    return truncateText(source.slice(range.start, range.valueEnd), 120);
  }
  return String(node);
}

function pairValueSourceStart(pair, fallback) {
  const syntaxToken = pair?.srcToken?.sep?.find?.(token =>
    token?.type === "anchor" || token?.type === "tag"
  );
  return Number.isInteger(syntaxToken?.offset) ? syntaxToken.offset : fallback;
}

function yamlComments(keyNode, valueNode) {
  const comments = [
    keyNode?.commentBefore,
    keyNode?.comment,
    valueNode?.commentBefore,
    valueNode?.comment,
  ].map(comment => String(comment || "").trim())
    .filter(Boolean);
  return [...new Set(comments)];
}

function normalizedRange(range, fallbackStart, fallbackEnd) {
  const start = Number.isInteger(range?.[0]) ? range[0] : fallbackStart;
  const valueEnd = Number.isInteger(range?.[1]) ? range[1] : Math.max(start, fallbackEnd);
  const end = Number.isInteger(range?.[2]) ? range[2] : valueEnd;
  return {
    start: Math.max(0, start),
    valueEnd: Math.max(start, valueEnd),
    end: Math.max(valueEnd, end),
  };
}

function normalizedOptionalRange(range) {
  return Array.isArray(range)
    ? normalizedRange(range, 0, 0)
    : null;
}

function normalizeYAMLError(error) {
  const positions = Array.isArray(error?.pos) ? error.pos : [];
  const offset = Number.isInteger(positions[0])
    ? positions[0]
    : Number.isInteger(error?.offset)
      ? error.offset
      : 0;
  const endOffset = Number.isInteger(positions[1]) ? positions[1] : offset + 1;
  return {
    message: error instanceof Error ? error.message : String(error),
    offset: Math.max(0, offset),
    length: Math.max(1, endOffset - offset),
  };
}

function truncateText(value, maxLength) {
  const normalized = String(value ?? "").replace(/\s+/gu, " ").trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, Math.max(1, maxLength - 1))}…`;
}
