// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/diagnostics.js.
const VOID_ELEMENTS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
  "meta", "param", "source", "track", "wbr",
]);

const RAW_TEXT_ELEMENTS = new Set(["script", "style", "textarea", "title"]);
const OPTIONAL_END_TAGS = new Set([
  "html", "head", "body", "li", "dt", "dd", "p", "thead", "tbody",
  "tfoot", "tr", "th", "td", "option", "optgroup",
]);
const FORM_CONTROLS = new Set(["input", "select", "textarea"]);
const P_AUTO_CLOSE_START_TAGS = new Set([
  "address", "article", "aside", "blockquote", "details", "div", "dl", "fieldset",
  "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6",
  "header", "hgroup", "hr", "main", "menu", "nav", "ol", "p", "pre", "search",
  "section", "table", "ul",
]);

export const HTML_INSPECTION_CHECKS = Object.freeze([
  { id: "structure" },
  { id: "documentBasics" },
  { id: "accessibility" },
  { id: "identifiers" },
]);

export async function runHTMLInspection(source, options = {}) {
  const text = String(source || "");
  const context = createInspectionContext(text);
  const inspectors = {
    structure: inspectStructure,
    documentBasics: inspectDocumentBasics,
    accessibility: inspectAccessibility,
    identifiers: inspectIdentifiers,
  };
  const results = [];

  for (const check of HTML_INSPECTION_CHECKS) {
    throwIfAborted(options.signal);
    options.onCheckStart?.({ id: check.id });
    if (typeof options.yieldToUI === "function") {
      await options.yieldToUI();
    }

    let result;
    try {
      result = {
        id: check.id,
        status: "completed",
        issues: inspectors[check.id](context),
      };
    } catch (error) {
      if (error?.name === "AbortError") {
        throw error;
      }
      result = {
        id: check.id,
        status: "failed",
        issues: [],
        error: error instanceof Error ? error.message : String(error),
      };
    }

    results.push(result);
    options.onCheckComplete?.(result);
  }

  const issues = results
    .flatMap(result => result.issues)
    .sort((left, right) => left.startOffset - right.startOffset || severityRank(left) - severityRank(right));

  return {
    results,
    issues,
    errorCount: issues.filter(issue => issue.severity === "error").length,
    warningCount: issues.filter(issue => issue.severity === "warning").length,
    infoCount: issues.filter(issue => issue.severity === "info").length,
    completedCount: results.filter(result => result.status === "completed").length,
  };
}

function createInspectionContext(source) {
  const lineStarts = [0];
  for (let index = 0; index < source.length; index += 1) {
    if (source.charCodeAt(index) === 10) {
      lineStarts.push(index + 1);
    }
  }
  return {
    source,
    lowerSource: source.toLowerCase(),
    lineStarts,
    tokens: scanHTMLTags(source),
  };
}

function inspectStructure(context) {
  const issues = [];
  const stack = [];

  for (const token of context.tokens) {
    if (token.isUnterminated) {
      issues.push(createIssue(context, "unterminated-tag", "error", token.nameStart, token.nameEnd, {
        tag: token.name,
      }));
      continue;
    }
    if (token.isClosing) {
      while (stack.length > 0 && OPTIONAL_END_TAGS.has(stack.at(-1).name) && stack.at(-1).name !== token.name) {
        stack.pop();
      }

      const matchIndex = findLastTagIndex(stack, token.name);
      if (matchIndex < 0) {
        issues.push(createIssue(context, "unexpected-closing-tag", "error", token.nameStart, token.nameEnd, {
          tag: token.name,
        }));
        continue;
      }

      for (let index = stack.length - 1; index > matchIndex; index -= 1) {
        const openToken = stack[index];
        if (!OPTIONAL_END_TAGS.has(openToken.name)) {
          issues.push(createIssue(context, "unclosed-tag", "error", openToken.nameStart, openToken.nameEnd, {
            tag: openToken.name,
            before: token.name,
          }));
        }
      }
      stack.length = matchIndex;
      continue;
    }

    autoCloseOptionalTag(stack, token.name);
    findDuplicateAttributes(token).forEach(attribute => {
      issues.push(createIssue(context, "duplicate-attribute", "warning", attribute.nameStart, attribute.nameEnd, {
        attribute: attribute.name,
        tag: token.name,
      }));
    });

    if (!token.isSelfClosing && !VOID_ELEMENTS.has(token.name)) {
      stack.push(token);
    }
  }

  stack.forEach(token => {
    if (!OPTIONAL_END_TAGS.has(token.name)) {
      issues.push(createIssue(context, "unclosed-tag", "error", token.nameStart, token.nameEnd, {
        tag: token.name,
      }));
    }
  });
  return issues;
}

function inspectDocumentBasics(context) {
  const opening = context.tokens.filter(token => !token.isClosing);
  const html = opening.find(token => token.name === "html");
  const looksLikeDocument = Boolean(html || /<!doctype\s+html\b/iu.test(context.source));
  if (!looksLikeDocument) {
    return [];
  }

  const issues = [];
  if (!/<!doctype\s+html\b/iu.test(context.source)) {
    issues.push(createIssue(context, "doctype-missing", "info", html?.start || 0, html?.nameEnd || 1));
  }
  if (html && !hasNonEmptyAttribute(html, "lang")) {
    issues.push(createIssue(context, "html-lang-missing", "warning", html.nameStart, html.nameEnd));
  }
  if (!opening.some(token => token.name === "title")) {
    issues.push(createIssue(context, "title-missing", "warning", html?.nameStart || 0, html?.nameEnd || 1));
  }
  if (!opening.some(isCharsetMetaTag)) {
    issues.push(createIssue(context, "charset-missing", "info", html?.nameStart || 0, html?.nameEnd || 1));
  }
  if (!opening.some(isViewportMetaTag)) {
    issues.push(createIssue(context, "viewport-missing", "warning", html?.nameStart || 0, html?.nameEnd || 1));
  }
  return issues;
}

function inspectAccessibility(context) {
  const issues = [];
  const labelTargets = new Set();
  let labelDepth = 0;
  let formDepth = 0;

  context.tokens.forEach(token => {
    if (token.isClosing) {
      if (token.name === "label") labelDepth = Math.max(0, labelDepth - 1);
      if (token.name === "form") formDepth = Math.max(0, formDepth - 1);
      return;
    }
    if (token.name === "label") {
      labelDepth += 1;
      const target = attributeValue(token, "for");
      if (target) labelTargets.add(target);
    }
    if (token.name === "form") formDepth += 1;
  });

  labelDepth = 0;
  formDepth = 0;
  context.tokens.forEach(token => {
    if (token.isClosing) {
      if (token.name === "label") labelDepth = Math.max(0, labelDepth - 1);
      if (token.name === "form") formDepth = Math.max(0, formDepth - 1);
      return;
    }

    const isInsideLabel = labelDepth > 0;
    const isInsideForm = formDepth > 0;
    if (token.name === "img" && !hasAttribute(token, "alt")) {
      issues.push(createIssue(context, "image-alt-missing", "warning", token.nameStart, token.nameEnd));
    }

    if (FORM_CONTROLS.has(token.name) && shouldInspectControl(token)) {
      const id = attributeValue(token, "id");
      const hasAccessibleName = isInsideLabel
        || (id && labelTargets.has(id))
        || hasNonEmptyAttribute(token, "aria-label")
        || hasNonEmptyAttribute(token, "aria-labelledby")
        || (token.name === "input" && hasNonEmptyAttribute(token, "title"));
      if (!hasAccessibleName) {
        issues.push(createIssue(context, "control-label-missing", "warning", token.nameStart, token.nameEnd, {
          tag: token.name,
        }));
      }
      if (isInsideForm && !hasNonEmptyAttribute(token, "name")) {
        issues.push(createIssue(context, "control-name-missing", "info", token.nameStart, token.nameEnd, {
          tag: token.name,
        }));
      }
    }

    if (token.name === "label") labelDepth += 1;
    if (token.name === "form") formDepth += 1;
  });

  return issues;
}

function inspectIdentifiers(context) {
  const issues = [];
  const identifiers = new Map();
  const pageTargets = new Set();
  const fragmentLinks = [];

  context.tokens.forEach(token => {
    if (token.isClosing) return;
    const idAttribute = findAttribute(token, "id");
    const id = idAttribute?.value?.trim();
    if (id) {
      if (identifiers.has(id)) {
        issues.push(createIssue(context, "duplicate-id", "warning", idAttribute.valueStart, idAttribute.valueEnd, {
          id,
          firstLine: identifiers.get(id).line,
        }));
      } else {
        identifiers.set(id, offsetPosition(context.lineStarts, idAttribute.valueStart));
      }
      pageTargets.add(id);
    }
    if (token.name === "a") {
      const name = attributeValue(token, "name")?.trim();
      if (name) pageTargets.add(name);
    }
    const hrefAttribute = findAttribute(token, "href");
    if (hrefAttribute?.value?.startsWith("#") && hrefAttribute.value.length > 1) {
      fragmentLinks.push({ token, attribute: hrefAttribute });
    }
  });

  fragmentLinks.forEach(({ attribute }) => {
    const rawTarget = attribute.value.slice(1);
    let target = rawTarget;
    try {
      target = decodeURIComponent(rawTarget);
    } catch {
      // Invalid escape sequences are already a broken target; keep the original text for the message.
    }
    if (!pageTargets.has(target)) {
      issues.push(createIssue(context, "fragment-target-missing", "warning", attribute.valueStart, attribute.valueEnd, {
        target,
      }));
    }
  });
  return issues;
}

export function scanHTMLTags(source) {
  const tokens = [];
  const lowerSource = source.toLowerCase();
  let cursor = 0;

  while (cursor < source.length) {
    const start = source.indexOf("<", cursor);
    if (start < 0) break;

    if (source.startsWith("<!--", start)) {
      const commentEnd = source.indexOf("-->", start + 4);
      cursor = commentEnd < 0 ? source.length : commentEnd + 3;
      continue;
    }
    if (source.startsWith("<![CDATA[", start)) {
      const cdataEnd = source.indexOf("]]>", start + 9);
      cursor = cdataEnd < 0 ? source.length : cdataEnd + 3;
      continue;
    }
    if (source[start + 1] === "!" || source[start + 1] === "?") {
      const declarationEnd = findTagEnd(source, start + 2);
      cursor = declarationEnd < 0 ? source.length : declarationEnd + 1;
      continue;
    }

    const token = parseTag(source, start);
    if (!token) {
      cursor = start + 1;
      continue;
    }
    tokens.push(token);
    cursor = token.end;

    if (!token.isClosing && !token.isSelfClosing && RAW_TEXT_ELEMENTS.has(token.name)) {
      const closingStart = lowerSource.indexOf(`</${token.name}`, cursor);
      if (closingStart >= 0) cursor = closingStart;
    }
  }
  return tokens;
}

function parseTag(source, start) {
  let cursor = start + 1;
  const isClosing = source[cursor] === "/";
  if (isClosing) cursor += 1;
  while (/\s/u.test(source[cursor] || "")) cursor += 1;

  const nameStart = cursor;
  if (!/[A-Za-z]/u.test(source[cursor] || "")) return null;
  cursor += 1;
  while (/[A-Za-z0-9:._-]/u.test(source[cursor] || "")) cursor += 1;
  const nameEnd = cursor;
  const tagEnd = findTagEnd(source, cursor);
  if (tagEnd < 0) {
    return {
      start,
      end: source.length,
      name: source.slice(nameStart, nameEnd).toLowerCase(),
      nameStart,
      nameEnd,
      isClosing,
      isSelfClosing: false,
      isUnterminated: true,
      attributes: [],
    };
  }

  const attributes = isClosing ? [] : parseAttributes(source, cursor, tagEnd);
  return {
    start,
    end: tagEnd + 1,
    name: source.slice(nameStart, nameEnd).toLowerCase(),
    nameStart,
    nameEnd,
    isClosing,
    isSelfClosing: !isClosing && /\/\s*>$/u.test(source.slice(start, tagEnd + 1)),
    attributes,
  };
}

function findTagEnd(source, start) {
  let quote = "";
  for (let cursor = start; cursor < source.length; cursor += 1) {
    const character = source[cursor];
    if (quote) {
      if (character === quote) quote = "";
    } else if (character === "\"" || character === "'") {
      quote = character;
    } else if (character === ">") {
      return cursor;
    }
  }
  return -1;
}

function parseAttributes(source, start, end) {
  const attributes = [];
  let cursor = start;
  while (cursor < end) {
    while (/\s/u.test(source[cursor] || "")) cursor += 1;
    if (cursor >= end || source[cursor] === "/") break;

    const nameStart = cursor;
    while (cursor < end && !/[\s=/>]/u.test(source[cursor])) cursor += 1;
    const nameEnd = cursor;
    if (nameStart === nameEnd) {
      cursor += 1;
      continue;
    }

    while (/\s/u.test(source[cursor] || "")) cursor += 1;
    let value = null;
    let valueStart = cursor;
    let valueEnd = cursor;
    if (source[cursor] === "=") {
      cursor += 1;
      while (/\s/u.test(source[cursor] || "")) cursor += 1;
      const quote = source[cursor] === "\"" || source[cursor] === "'" ? source[cursor] : "";
      if (quote) {
        cursor += 1;
        valueStart = cursor;
        while (cursor < end && source[cursor] !== quote) cursor += 1;
        valueEnd = cursor;
        value = source.slice(valueStart, valueEnd);
        if (source[cursor] === quote) cursor += 1;
      } else {
        valueStart = cursor;
        while (cursor < end && !/[\s>]/u.test(source[cursor])) cursor += 1;
        valueEnd = cursor;
        value = source.slice(valueStart, valueEnd);
      }
    }

    attributes.push({
      name: source.slice(nameStart, nameEnd).toLowerCase(),
      nameStart,
      nameEnd,
      value,
      valueStart,
      valueEnd,
    });
  }
  return attributes;
}

function autoCloseOptionalTag(stack, nextName) {
  const top = stack.at(-1)?.name;
  const shouldClose = (top === "li" && nextName === "li")
    || ((top === "dt" || top === "dd") && (nextName === "dt" || nextName === "dd"))
    || (top === "p" && P_AUTO_CLOSE_START_TAGS.has(nextName))
    || ((top === "thead" || top === "tbody" || top === "tfoot") && (nextName === "thead" || nextName === "tbody" || nextName === "tfoot"))
    || (top === "tr" && nextName === "tr")
    || ((top === "th" || top === "td") && (nextName === "th" || nextName === "td"))
    || (top === "option" && (nextName === "option" || nextName === "optgroup"))
    || (top === "optgroup" && nextName === "optgroup");
  if (shouldClose) stack.pop();
}

function findLastTagIndex(stack, tagName) {
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    if (stack[index].name === tagName) return index;
  }
  return -1;
}

function findDuplicateAttributes(token) {
  const seen = new Set();
  return token.attributes.filter(attribute => {
    if (seen.has(attribute.name)) return true;
    seen.add(attribute.name);
    return false;
  });
}

function findAttribute(token, name) {
  return token.attributes.find(attribute => attribute.name === name);
}

function hasAttribute(token, name) {
  return Boolean(findAttribute(token, name));
}

function attributeValue(token, name) {
  return findAttribute(token, name)?.value ?? "";
}

function hasNonEmptyAttribute(token, name) {
  return Boolean(attributeValue(token, name).trim());
}

function isCharsetMetaTag(token) {
  if (token.name !== "meta") return false;
  if (hasNonEmptyAttribute(token, "charset")) return true;
  return attributeValue(token, "http-equiv").toLowerCase() === "content-type"
    && /charset=/iu.test(attributeValue(token, "content"));
}

function isViewportMetaTag(token) {
  return token.name === "meta" && attributeValue(token, "name").toLowerCase() === "viewport";
}

function shouldInspectControl(token) {
  if (token.name !== "input") return true;
  const type = attributeValue(token, "type").toLowerCase();
  return !["hidden", "button", "submit", "reset", "image"].includes(type);
}

function createIssue(context, code, severity, startOffset, endOffset, values = {}) {
  const safeStart = Math.max(0, Math.min(context.source.length, Number(startOffset) || 0));
  const safeEnd = Math.max(safeStart + 1, Math.min(context.source.length, Number(endOffset) || safeStart + 1));
  const position = offsetPosition(context.lineStarts, safeStart);
  const lineEnd = context.source.indexOf("\n", safeStart);
  const excerptEnd = lineEnd < 0 ? context.source.length : lineEnd;
  return {
    id: `${code}:${safeStart}:${safeEnd}`,
    code,
    severity,
    startOffset: safeStart,
    endOffset: safeEnd,
    line: position.line,
    startColumn: position.column,
    excerpt: context.source.slice(context.lineStarts[position.line - 1], excerptEnd).trim().slice(0, 180),
    values,
  };
}

function offsetPosition(lineStarts, offset) {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (lineStarts[middle] <= offset) low = middle + 1;
    else high = middle - 1;
  }
  const lineIndex = Math.max(0, high);
  return { line: lineIndex + 1, column: offset - lineStarts[lineIndex] + 1 };
}

function severityRank(issue) {
  if (issue.severity === "error") return 0;
  if (issue.severity === "warning") return 1;
  return 2;
}

function throwIfAborted(signal) {
  if (!signal?.aborted) return;
  const error = new Error("HTML inspection was cancelled");
  error.name = "AbortError";
  throw error;
}
