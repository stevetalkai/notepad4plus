// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/markdown/diagnostics.js.
import GithubSlugger from "github-slugger";
import { toString } from "mdast-util-to-string";
import { visit } from "unist-util-visit";
import { parseMarkdownAst } from "../markdownPreview/core/astIndex.js";

export const MARKDOWN_INSPECTION_CHECKS = Object.freeze([
  { id: "structure", run: inspectDocumentStructure },
  { id: "headings", run: inspectHeadings },
  { id: "links", run: inspectLinks },
  { id: "images", run: inspectImages },
  { id: "tables", run: inspectTables },
  { id: "references", run: inspectReferenceDefinitions },
  { id: "code", run: inspectCodeBlocks },
  { id: "frontmatter", run: inspectFrontmatter },
  { id: "localResources", run: inspectLocalResources },
]);

export async function runMarkdownInspection(source, options = {}) {
  const context = createInspectionContext(source, options);
  const results = [];

  for (const check of MARKDOWN_INSPECTION_CHECKS) {
    throwIfAborted(options.signal);
    options.onCheckStart?.({ id: check.id });
    await options.yieldToUI?.();

    let result;
    try {
      const outcome = await check.run(context);
      result = normalizeCheckResult(check.id, outcome);
    } catch (error) {
      if (isAbortError(error) || options.signal?.aborted) {
        throw error;
      }
      result = {
        id: check.id,
        status: "failed",
        issues: [],
        errorMessage: error instanceof Error ? error.message : String(error),
      };
    }

    results.push(result);
    options.onCheckComplete?.(result);
    await options.yieldToUI?.();
  }

  return createInspectionReport(results);
}

export function createInspectionReport(results) {
  const normalizedResults = Array.isArray(results) ? results : [];
  const issues = normalizedResults.flatMap((result) => result.issues || []);
  return {
    results: normalizedResults,
    issues,
    errorCount: issues.filter((issue) => issue.severity === "error").length,
    warningCount: issues.filter((issue) => issue.severity === "warning").length,
    infoCount: issues.filter((issue) => issue.severity === "info").length,
    completedCount: normalizedResults.filter((result) => result.status === "completed").length,
    skippedCount: normalizedResults.filter((result) => result.status === "skipped").length,
    failedCount: normalizedResults.filter((result) => result.status === "failed").length,
  };
}

function createInspectionContext(source, options) {
  const text = String(source || "");
  return {
    source: text,
    lines: text.split(/\r?\n/u),
    tree: parseMarkdownAst(text),
    baseURL: String(options.baseURL || ""),
    fetchImpl: options.fetchImpl || globalThis.fetch,
    checkLocalResources: options.checkLocalResources,
    signal: options.signal,
  };
}

function normalizeCheckResult(checkID, outcome) {
  const value = outcome || {};
  return {
    id: checkID,
    status: value.status || "completed",
    issues: (value.issues || []).map((issue, index) => ({
      ...issue,
      id: issue.id || `${checkID}-${index + 1}`,
      checkID,
    })),
    noteCode: value.noteCode || "",
    noteValues: value.noteValues || {},
  };
}

function inspectDocumentStructure(context) {
  const issues = [];
  if (context.source.includes("\0")) {
    issues.push(createIssue(context, "document-null-character", "error", 1));
  }
  return { issues };
}

function inspectHeadings(context) {
  const headings = [];
  visit(context.tree, "heading", (node) => {
    headings.push({ node, title: toString(node).trim() });
  });

  const issues = [];
  const seenTitles = new Map();
  let previousDepth = null;

  for (const heading of headings) {
    const line = nodeLine(heading.node);
    if (!heading.title) {
      issues.push(createIssue(context, "heading-empty", "warning", line, heading.node));
    }
    if (previousDepth !== null && heading.node.depth > previousDepth + 1) {
      issues.push(createIssue(context, "heading-level-skip", "warning", line, heading.node, {
        from: previousDepth,
        to: heading.node.depth,
      }));
    }

    const normalizedTitle = heading.title.toLocaleLowerCase();
    if (normalizedTitle) {
      if (seenTitles.has(normalizedTitle)) {
        issues.push(createIssue(context, "heading-duplicate", "info", line, heading.node, {
          title: heading.title,
          firstLine: seenTitles.get(normalizedTitle),
        }));
      } else {
        seenTitles.set(normalizedTitle, line);
      }
    }
    previousDepth = heading.node.depth;
  }

  return { issues };
}

function inspectLinks(context) {
  const headingAnchors = collectHeadingAnchors(context.tree);
  const issues = [];

  visit(context.tree, "link", (node) => {
    const url = String(node.url || "").trim();
    if (!url) {
      issues.push(createIssue(context, "link-empty", "warning", nodeLine(node), node));
      return;
    }
    if (!url.startsWith("#")) {
      return;
    }

    const anchor = decodedAnchor(url);
    if (!anchor || !headingAnchors.has(anchor)) {
      issues.push(createIssue(context, "link-anchor-missing", "error", nodeLine(node), node, {
        target: url,
      }));
    }
  });

  return { issues };
}

function inspectImages(context) {
  const issues = [];
  visit(context.tree, (node) => node.type === "image" || node.type === "imageReference", (node) => {
    const alt = String(node.alt || "").trim();
    if (!alt) {
      issues.push(createIssue(context, "image-alt-missing", "warning", nodeLine(node), node));
    }
    if (node.type === "image" && !String(node.url || "").trim()) {
      issues.push(createIssue(context, "image-url-empty", "error", nodeLine(node), node));
    }
  });
  return { issues };
}

function inspectTables(context) {
  const issues = [];
  visit(context.tree, "table", (table) => {
    const rows = Array.isArray(table.children) ? table.children : [];
    const expected = rows[0]?.children?.length || 0;
    rows.slice(1).forEach((row) => {
      const actual = row.children?.length || 0;
      if (actual !== expected) {
        issues.push(createIssue(context, "table-column-count", "error", nodeLine(row), row, {
          expected,
          actual,
        }));
      }
    });
  });
  return { issues };
}

function inspectReferenceDefinitions(context) {
  const definitions = new Map();
  const references = [];
  const seenReferences = new Set();
  const issues = [];

  visit(context.tree, (node) => node.type === "definition", (node) => {
    const identifier = normalizedIdentifier(node.identifier);
    if (definitions.has(identifier)) {
      issues.push(createIssue(context, "reference-duplicate", "warning", nodeLine(node), node, {
        label: node.label || node.identifier,
        firstLine: nodeLine(definitions.get(identifier)),
      }));
      return;
    }
    definitions.set(identifier, node);
  });

  visit(context.tree, (node) => node.type === "linkReference" || node.type === "imageReference", (node) => {
    const identifier = normalizedIdentifier(node.identifier);
    const line = nodeLine(node);
    references.push({ identifier, label: node.label || node.identifier, line, node });
    seenReferences.add(`${line}:${identifier}`);
  });

  scanExplicitReferenceUses(context.tree).forEach((reference) => {
    const key = `${reference.line}:${reference.identifier}`;
    if (!seenReferences.has(key)) {
      references.push(reference);
      seenReferences.add(key);
    }
  });

  references.forEach((reference) => {
    if (!definitions.has(reference.identifier)) {
      issues.push(createIssue(context, "reference-undefined", "error", reference.line, reference.node, {
        label: reference.label,
      }));
    }
  });

  return { issues };
}

function scanExplicitReferenceUses(tree) {
  const references = [];
  const pattern = /!?\[([^\]]*)\]\[([^\]]*)\]/gu;
  visit(tree, "text", (node) => {
    const text = String(node.value || "");
    for (const match of text.matchAll(pattern)) {
      const label = match[2] || match[1];
      const identifier = normalizedIdentifier(label);
      if (identifier) {
        const lineOffset = text.slice(0, match.index).split("\n").length - 1;
        references.push({
          identifier,
          label,
          line: nodeLine(node) + lineOffset,
          node: null,
        });
      }
    }
  });
  return references;
}

function inspectCodeBlocks(context) {
  const issues = [];
  visit(context.tree, "code", (node) => {
    const line = nodeLine(node);
    if (isFenceLine(context.lines[line - 1]) && !String(node.lang || "").trim()) {
      issues.push(createIssue(context, "code-language-missing", "info", line, node));
    }
  });

  const unclosedFence = findUnclosedFence(context.lines);
  if (unclosedFence) {
    issues.push(createIssue(context, "code-fence-unclosed", "error", unclosedFence.line, null, {
      marker: unclosedFence.marker,
    }));
  }
  return { issues };
}

function inspectFrontmatter(context) {
  const firstLine = context.lines[0]?.trim();
  if (firstLine !== "---" && firstLine !== "+++") {
    return { issues: [] };
  }

  const closingIndex = context.lines.slice(1).findIndex((line) => line.trim() === firstLine);
  if (closingIndex < 0) {
    return {
      issues: [createIssue(context, "frontmatter-unclosed", "error", 1, null, { marker: firstLine })],
    };
  }

  const issues = [];
  const seenKeys = new Map();
  const contentLines = context.lines.slice(1, closingIndex + 1);
  const keyPattern = firstLine === "---"
    ? /^([A-Za-z0-9_.-]+)\s*:/u
    : /^([A-Za-z0-9_.-]+)\s*=/u;

  contentLines.forEach((lineText, index) => {
    if (!lineText || /^\s/u.test(lineText) || lineText.trimStart().startsWith("#")) {
      return;
    }
    const match = lineText.match(keyPattern);
    if (!match) {
      return;
    }
    const key = match[1];
    const line = index + 2;
    if (seenKeys.has(key)) {
      issues.push(createIssue(context, "frontmatter-duplicate-key", "warning", line, null, {
        key,
        firstLine: seenKeys.get(key),
      }));
      return;
    }
    seenKeys.set(key, line);
  });

  return { issues };
}

async function inspectLocalResources(context) {
  const resources = collectLocalResources(context.tree);
  if (resources.length === 0) {
    return { issues: [] };
  }
  const metadata = typeof context.checkLocalResources === "function"
    ? await context.checkLocalResources(resources, context.signal) : null;
  throwIfAborted(context.signal);
  if (metadata?.available === false || (!metadata && (!context.baseURL || typeof context.fetchImpl !== "function"))) {
    return {
      status: "skipped",
      issues: [],
      noteCode: "local-resource-unavailable",
      noteValues: { count: resources.length },
    };
  }

  const issues = [];
  let failedCount = 0;

  for (const resource of resources) {
    throwIfAborted(context.signal);
    let url;
    try {
      url = new URL(resource.url, metadata ? "https://markdown-local.invalid/" : context.baseURL);
    } catch {
      issues.push(createIssue(context, "local-resource-invalid", "error", resource.line, null, {
        path: resource.url,
      }));
      continue;
    }

    try {
      const response = metadata ? metadata.results.get(resource.url) : await context.fetchImpl(url, {
        method: "HEAD",
        cache: "no-store",
        signal: context.signal,
      });
      if (metadata && response?.status === null) { failedCount += 1; continue; }
      if (response.ok || metadata && response.status === 200) {
        continue;
      }
      const code = response.status === 403
        ? "local-resource-forbidden"
        : "local-resource-missing";
      issues.push(createIssue(context, code, "error", resource.line, null, {
        path: resource.url,
        kind: resource.kind,
        status: response.status,
      }));
    } catch (error) {
      if (isAbortError(error) || context.signal?.aborted) {
        throw error;
      }
      failedCount += 1;
    }
  }

  return {
    issues,
    noteCode: failedCount > 0 ? "local-resource-partial" : "",
    noteValues: { count: failedCount },
  };
}

function collectHeadingAnchors(tree) {
  const anchors = new Set(["top"]);
  const slugger = new GithubSlugger();
  visit(tree, "heading", (node) => {
    anchors.add(slugger.slug(toString(node)));
  });
  return anchors;
}

function collectLocalResources(tree) {
  const resources = [];
  const seen = new Set();
  const pushResource = (url, kind, line) => {
    const normalizedURL = String(url || "").trim();
    if (!isCheckableLocalURL(normalizedURL)) {
      return;
    }
    const key = `${kind}:${normalizedURL}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    resources.push({ url: normalizedURL, kind, line });
  };

  visit(tree, (node) => node.type === "link" || node.type === "image" || node.type === "definition", (node) => {
    const kind = node.type === "image" ? "image" : "file";
    pushResource(node.url, kind, nodeLine(node));
  });

  visit(tree, "html", (node) => {
    const html = String(node.value || "");
    const attributePattern = /\b(src|href)\s*=\s*(["'])(.*?)\2/giu;
    for (const match of html.matchAll(attributePattern)) {
      pushResource(match[3], match[1].toLowerCase() === "src" ? "image" : "file", nodeLine(node));
    }
  });

  return resources;
}

function isCheckableLocalURL(value) {
  if (!value || value.startsWith("#") || value.startsWith("//")) {
    return false;
  }
  if (/^[A-Za-z][A-Za-z\d+.-]*:/u.test(value)) {
    return false;
  }
  return true;
}

function findUnclosedFence(lines) {
  let openFence = null;
  lines.forEach((lineText, index) => {
    const match = String(lineText || "").match(/^ {0,3}(`{3,}|~{3,})(.*)$/u);
    if (!match) {
      return;
    }
    const marker = match[1];
    if (!openFence) {
      openFence = { character: marker[0], length: marker.length, line: index + 1, marker };
      return;
    }
    const isClosing = marker[0] === openFence.character
      && marker.length >= openFence.length
      && !match[2].trim();
    if (isClosing) {
      openFence = null;
    }
  });
  return openFence;
}

function isFenceLine(value) {
  return /^ {0,3}(?:`{3,}|~{3,})/u.test(String(value || ""));
}

function decodedAnchor(url) {
  const raw = String(url || "").slice(1);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function normalizedIdentifier(value) {
  return String(value || "").trim().replace(/\s+/gu, " ").toLocaleLowerCase();
}

function createIssue(context, code, severity, line, node = null, values = {}) {
  const safeLine = Number.isInteger(line) && line > 0 ? line : 1;
  const startColumn = node?.position?.start?.column || 1;
  const endColumn = Math.max(startColumn + 1, node?.position?.end?.column || startColumn + 1);
  return {
    code,
    severity,
    line: safeLine,
    startColumn,
    endColumn,
    excerpt: context.lines[safeLine - 1] || "",
    values,
  };
}

function nodeLine(node) {
  return node?.position?.start?.line || 1;
}

function throwIfAborted(signal) {
  if (!signal?.aborted) {
    return;
  }
  const error = new Error("Markdown inspection cancelled");
  error.name = "AbortError";
  throw error;
}

function isAbortError(error) {
  return error?.name === "AbortError";
}
