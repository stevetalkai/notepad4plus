// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/htmlStructure.js.
import { scanHTMLTags } from "./diagnostics.js";

const OUTLINE_TAGS = new Set([
  "html", "head", "body",
  "header", "nav", "main", "section", "article", "aside", "footer",
  "h1", "h2", "h3", "h4", "h5", "h6",
  "form", "fieldset", "details", "dialog",
  "ul", "ol", "dl", "table",
]);
const VOID_ELEMENTS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
  "meta", "param", "source", "track", "wbr",
]);
const HEADING_TAG_PATTERN = /^h[1-6]$/u;

export function buildHTMLStructure(source) {
  const text = String(source || "");
  const roots = [];
  const stack = [];

  for (const token of scanHTMLTags(text)) {
    if (token.isClosing) {
      closeStackAtTag(stack, token.name, token.start, text);
      continue;
    }

    const parent = nearestOutlineNode(stack);
    const shouldInclude = shouldIncludeToken(token, parent);
    const node = shouldInclude ? createNode(token, text) : null;
    if (node) {
      if (parent) parent.children.push(node);
      else roots.push(node);
    }

    if (!token.isSelfClosing && !VOID_ELEMENTS.has(token.name)) {
      stack.push({ token, node });
    }
  }

  while (stack.length > 0) {
    closeStackEntry(stack.pop(), text.length, text);
  }
  return roots;
}

function shouldIncludeToken(token, parent) {
  if (OUTLINE_TAGS.has(token.name)) return true;
  if (token.name === "div") {
    return Boolean(attributeValue(token, "id") || attributeValue(token, "class"))
      || parent === null;
  }
  return false;
}

function createNode(token, source) {
  const id = attributeValue(token, "id").trim();
  const classes = attributeValue(token, "class")
    .trim()
    .split(/\s+/u)
    .filter(Boolean)
    .slice(0, 2);
  const accessibleName = attributeValue(token, "aria-label").trim();
  return {
    id: `html-structure:${token.start}`,
    tag: token.name,
    label: labelForToken(token, { id, classes, accessibleName }),
    startOffset: token.start,
    endOffset: token.end,
    line: lineNumberAtOffset(source, token.start),
    children: [],
  };
}

function labelForToken(token, { id, classes, accessibleName }) {
  let detail = "";
  if (id) detail += `#${id}`;
  if (classes.length > 0) detail += classes.map(name => `.${name}`).join("");
  if (!detail && accessibleName) detail = ` “${truncate(accessibleName)}”`;
  return `${token.name}${detail}`;
}

function closeStackAtTag(stack, tagName, closingStart, source) {
  let matchingIndex = -1;
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    if (stack[index].token.name === tagName) {
      matchingIndex = index;
      break;
    }
  }
  if (matchingIndex < 0) return;

  for (let index = stack.length - 1; index >= matchingIndex; index -= 1) {
    closeStackEntry(stack.pop(), closingStart, source);
  }
}

function closeStackEntry(entry, closingStart, source) {
  const node = entry?.node;
  if (!node) return;

  if (HEADING_TAG_PATTERN.test(node.tag)) {
    const headingText = source
      .slice(entry.token.end, closingStart)
      .replace(/<[^>]*>/gu, " ")
      .replace(/&nbsp;/giu, " ")
      .replace(/&amp;/giu, "&")
      .replace(/&lt;/giu, "<")
      .replace(/&gt;/giu, ">")
      .replace(/\s+/gu, " ")
      .trim();
    if (headingText) node.label = `${node.tag} “${truncate(headingText)}”`;
  }
}

function nearestOutlineNode(stack) {
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    if (stack[index].node) return stack[index].node;
  }
  return null;
}

function attributeValue(token, name) {
  return token.attributes?.find(attribute => attribute.name === name)?.value || "";
}

function lineNumberAtOffset(source, offset) {
  let line = 1;
  for (let index = 0; index < offset; index += 1) {
    if (source.charCodeAt(index) === 10) line += 1;
  }
  return line;
}

function truncate(value, limit = 42) {
  const text = String(value || "");
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}
