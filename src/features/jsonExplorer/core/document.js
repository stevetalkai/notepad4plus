// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/json/document.js。
// 除本来源说明外，保留原模块内容。

import JSON5 from "json5";

export const JSONDocumentFormat = Object.freeze({
  json: "json",
  jsonc: "jsonc",
  json5: "json5",
});

export function resolveJSONDocumentFormat(fileName, languageID) {
  const normalizedName = String(fileName || "").trim().toLowerCase();
  if (normalizedName.endsWith(".json5") || languageID === "json5") {
    return JSONDocumentFormat.json5;
  }
  if (normalizedName.endsWith(".jsonc")) {
    return JSONDocumentFormat.jsonc;
  }
  return JSONDocumentFormat.json;
}

export async function parseJSONDocument(text, format = JSONDocumentFormat.json) {
  const source = String(text ?? "");
  try {
    let root;
    if (format === JSONDocumentFormat.json5) {
      const { parse } = await import("acorn");
      root = parseJSON5Root(source, parse);
    } else {
      const parser = await import("jsonc-parser");
      root = parseJSONOrJSONCRoot(source, format, parser);
    }
    return {
      ok: true,
      document: indexDocument(root, format, source.length),
      error: null,
    };
  } catch (error) {
    return {
      ok: false,
      document: null,
      error: normalizeParseError(error, source),
    };
  }
}

function parseJSONOrJSONCRoot(source, format, parser) {
  const errors = [];
  const root = parser.parseTree(source, errors, {
    allowTrailingComma: format === JSONDocumentFormat.jsonc,
    disallowComments: format === JSONDocumentFormat.json,
    allowEmptyContent: false,
  });
  if (!root || errors.length > 0) {
    const first = errors[0] || { error: 0, offset: 0, length: 1 };
    const message = first.error
      ? parser.printParseErrorCode(first.error)
      : "JSON 内容为空";
    throw sourceError(message, first.offset, first.length);
  }
  return buildJSONCNode(root, null, null, [], "root", 0, parser.getNodeValue);
}

function buildJSONCNode(astNode, key, keyNode, path, id, depth, getNodeValue) {
  const children = [];
  if (astNode.type === "object") {
    for (let index = 0; index < (astNode.children || []).length; index += 1) {
      const propertyNode = astNode.children[index];
      const propertyKeyNode = propertyNode.children?.[0];
      const valueNode = propertyNode.children?.[1];
      if (!propertyKeyNode || !valueNode) {
        continue;
      }
      const propertyKey = String(propertyKeyNode.value);
      children.push(buildJSONCNode(
        valueNode,
        propertyKey,
        propertyKeyNode,
        [...path, propertyKey],
        `${id}.${index}`,
        depth + 1,
        getNodeValue
      ));
    }
  } else if (astNode.type === "array") {
    for (let index = 0; index < (astNode.children || []).length; index += 1) {
      children.push(buildJSONCNode(
        astNode.children[index],
        index,
        null,
        [...path, index],
        `${id}.${index}`,
        depth + 1,
        getNodeValue
      ));
    }
  }

  return createNode({
    id,
    key,
    path,
    depth,
    type: astNode.type,
    value: getNodeValue(astNode),
    children,
    startOffset: astNode.offset,
    endOffset: astNode.offset + astNode.length,
    keyStartOffset: keyNode?.offset,
    keyEndOffset: keyNode ? keyNode.offset + keyNode.length : undefined,
  });
}

function parseJSON5Root(source, parseJavaScript) {
  JSON5.parse(source);
  const wrapped = `(${source}\n)`;
  const program = parseJavaScript(wrapped, {
    ecmaVersion: "latest",
    sourceType: "script",
  });
  const expression = program.body?.[0]?.expression;
  if (!expression) {
    throw sourceError("无法读取 JSON5 结构", 0, 1);
  }
  return buildJSON5Node(expression, null, null, [], "root", 0);
}

function buildJSON5Node(astNode, key, keyNode, path, id, depth) {
  const children = [];
  if (astNode.type === "ObjectExpression") {
    for (let index = 0; index < astNode.properties.length; index += 1) {
      const property = astNode.properties[index];
      const propertyKey = json5PropertyKey(property.key);
      children.push(buildJSON5Node(
        property.value,
        propertyKey,
        property.key,
        [...path, propertyKey],
        `${id}.${index}`,
        depth + 1
      ));
    }
  } else if (astNode.type === "ArrayExpression") {
    for (let index = 0; index < astNode.elements.length; index += 1) {
      const element = astNode.elements[index];
      if (!element) {
        continue;
      }
      children.push(buildJSON5Node(
        element,
        index,
        null,
        [...path, index],
        `${id}.${index}`,
        depth + 1
      ));
    }
  }

  const value = json5NodeValue(astNode, children);
  return createNode({
    id,
    key,
    path,
    depth,
    type: typeForValue(value),
    value,
    children,
    startOffset: shiftJSON5Offset(astNode.start),
    endOffset: shiftJSON5Offset(astNode.end),
    keyStartOffset: keyNode ? shiftJSON5Offset(keyNode.start) : undefined,
    keyEndOffset: keyNode ? shiftJSON5Offset(keyNode.end) : undefined,
  });
}

function json5PropertyKey(keyNode) {
  if (keyNode.type === "Identifier") {
    return keyNode.name;
  }
  if (keyNode.type === "Literal") {
    return String(keyNode.value);
  }
  throw sourceError("不支持的 JSON5 属性名", shiftJSON5Offset(keyNode.start), 1);
}

function json5NodeValue(astNode, children) {
  if (astNode.type === "ObjectExpression") {
    const value = Object.create(null);
    for (const child of children) {
      value[String(child.key)] = child.value;
    }
    return value;
  }
  if (astNode.type === "ArrayExpression") {
    return children.map(child => child.value);
  }
  if (astNode.type === "Literal") {
    return astNode.value;
  }
  if (astNode.type === "Identifier") {
    if (astNode.name === "Infinity") return Infinity;
    if (astNode.name === "NaN") return Number.NaN;
  }
  if (astNode.type === "UnaryExpression" && ["+", "-"].includes(astNode.operator)) {
    const operand = json5NodeValue(astNode.argument, []);
    return astNode.operator === "-" ? -operand : +operand;
  }
  throw sourceError(
    `不支持的 JSON5 值：${astNode.type}`,
    shiftJSON5Offset(astNode.start),
    Math.max(1, astNode.end - astNode.start)
  );
}

function createNode({
  id,
  key,
  path,
  depth,
  type,
  value,
  children,
  startOffset,
  endOffset,
  keyStartOffset,
  keyEndOffset,
}) {
  const extentStartOffset = Number.isInteger(keyStartOffset)
    ? Math.min(keyStartOffset, startOffset)
    : startOffset;
  return {
    id,
    key,
    path,
    pathKey: pathKey(path),
    depth,
    type,
    value,
    children,
    parentId: null,
    startOffset,
    endOffset,
    extentStartOffset,
    keyStartOffset,
    keyEndOffset,
  };
}

function indexDocument(root, format, sourceLength) {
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
    format,
    root,
    nodes,
    nodesById,
    nodesByPath,
    sourceLength,
  };
}

export function findNodeAtOffset(document, offset) {
  if (!document?.root || !Number.isInteger(offset)) {
    return null;
  }
  const visit = (node) => {
    for (const child of node.children) {
      if (
        offset >= child.extentStartOffset
        && offset <= child.endOffset
      ) {
        return visit(child);
      }
    }
    return node;
  };
  const root = document.root;
  if (offset < root.startOffset || offset > root.endOffset) {
    return root;
  }
  return visit(root);
}

export function findNodeByPathOrAncestor(document, path) {
  let candidate = Array.isArray(path) ? path : [];
  while (candidate.length >= 0) {
    const node = document?.nodesByPath?.get(pathKey(candidate));
    if (node) {
      return node;
    }
    if (candidate.length === 0) {
      break;
    }
    candidate = candidate.slice(0, -1);
  }
  return document?.root || null;
}

export function pathKey(path) {
  return JSON.stringify(Array.isArray(path) ? path : []);
}

export function formatJSONPath(path) {
  return (Array.isArray(path) ? path : []).reduce((result, segment) => {
    if (typeof segment === "number") {
      return `${result}[${segment}]`;
    }
    if (/^[A-Za-z_$][A-Za-z0-9_$]*$/u.test(segment)) {
      return `${result}.${segment}`;
    }
    return `${result}[${JSON.stringify(segment)}]`;
  }, "$");
}

export function formatJSONPointer(path) {
  return (Array.isArray(path) ? path : [])
    .map(segment => String(segment).replace(/~/gu, "~0").replace(/\//gu, "~1"))
    .map(segment => `/${segment}`)
    .join("");
}

export function nodeDisplayValue(node, maxLength = 80) {
  if (!node) return "";
  if (node.type === "object") return `{${node.children.length}}`;
  if (node.type === "array") return `[${node.children.length}]`;
  if (node.type === "string") return truncateText(node.value, maxLength);
  if (node.type === "null") return "null";
  if (typeof node.value === "number" && Number.isNaN(node.value)) return "NaN";
  if (node.value === Infinity) return "Infinity";
  if (node.value === -Infinity) return "-Infinity";
  return truncateText(String(node.value), maxLength);
}

export function copyableNodeValue(node, format) {
  if (!node) return "";
  if (node.type === "string") return node.value;
  if (node.type === "null") return "null";
  if (node.type === "object" || node.type === "array") {
    return format === JSONDocumentFormat.json5
      ? JSON5.stringify(node.value, null, 2)
      : JSON.stringify(node.value, null, 2);
  }
  return nodeDisplayValue(node, Number.MAX_SAFE_INTEGER);
}

export function typeForValue(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function truncateText(value, maxLength) {
  const normalized = String(value ?? "").replace(/\s+/gu, " ").trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, Math.max(1, maxLength - 1))}…`;
}

function shiftJSON5Offset(offset) {
  return Math.max(0, Number(offset || 0) - 1);
}

function sourceError(message, offset, length) {
  const error = new Error(message);
  error.offset = Math.max(0, Number(offset || 0));
  error.length = Math.max(1, Number(length || 1));
  return error;
}

function normalizeParseError(error, source) {
  const offset = Number.isInteger(error?.offset)
    ? error.offset
    : offsetFromLineColumn(source, error?.lineNumber, error?.columnNumber);
  return {
    message: error instanceof Error ? error.message : String(error),
    offset,
    length: Math.max(1, Number(error?.length || 1)),
  };
}

function offsetFromLineColumn(source, lineNumber, columnNumber) {
  if (!Number.isInteger(lineNumber) || !Number.isInteger(columnNumber)) {
    return 0;
  }
  const lines = source.split("\n");
  let offset = 0;
  for (let index = 0; index < lineNumber - 1 && index < lines.length; index += 1) {
    offset += lines[index].length + 1;
  }
  return offset + Math.max(0, columnNumber - 1);
}
