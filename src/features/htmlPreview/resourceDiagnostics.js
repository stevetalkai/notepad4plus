// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/resourceDiagnostics.js.
import { scanHTMLTags } from "./diagnostics.js";

export const HTML_RESOURCE_INSPECTION_CHECKS = Object.freeze([
  { id: "resourcePaths" },
  { id: "resourceAvailability" },
]);

const RESOURCE_ATTRIBUTES = new Set(["src", "href", "poster", "data"]);
const MAX_PARALLEL_REQUESTS = 6;

export async function runHTMLResourceInspection(source, options = {}) {
  const context = createResourceContext(source, options.baseURL);
  const inspectors = {
    resourcePaths: () => inspectResourcePaths(context),
    resourceAvailability: () => inspectResourceAvailability(context, options),
  };
  const results = [];

  for (const check of HTML_RESOURCE_INSPECTION_CHECKS) {
    throwIfAborted(options.signal);
    options.onCheckStart?.({ id: check.id });
    await options.yieldToUI?.();

    let result;
    try {
      result = {
        id: check.id,
        status: "completed",
        issues: await inspectors[check.id](),
      };
    } catch (error) {
      if (isAbortError(error) || options.signal?.aborted) throw error;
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

function createResourceContext(source, rawBaseURL) {
  const text = String(source || "");
  const resources = collectHTMLResources(text);
  const lineStarts = collectLineStarts(text);
  const documentBaseURL = normalizedURL(rawBaseURL);
  const explicitBase = resources.find(resource => resource.kind === "base");
  const effectiveBaseURL = explicitBase && documentBaseURL
    ? normalizedURL(explicitBase.path, documentBaseURL)
    : documentBaseURL;
  const localRoot = documentBaseURL
    ? { origin: documentBaseURL.origin, path: previewRootPath(documentBaseURL.pathname) }
    : null;

  return {
    source: text,
    lineStarts,
    documentBaseURL,
    localRoot,
    resources: resources
      .filter(resource => resource.kind !== "base")
      .map(resource => classifyResource(resource, effectiveBaseURL, localRoot)),
    explicitBase: explicitBase
      ? classifyResource(explicitBase, documentBaseURL, localRoot)
      : null,
  };
}

function inspectResourcePaths(context) {
  const issues = [];
  const resources = context.explicitBase
    ? [context.explicitBase, ...context.resources]
    : context.resources;

  for (const resource of resources) {
    if (!resource.problemCode) continue;
    issues.push(createIssue(
      context,
      resource.problemCode,
      resource.problemCode === "resource-base-unavailable" ? "info" : "warning",
      resource.startOffset,
      resource.endOffset,
      { path: resource.path }
    ));
  }

  if (!context.documentBaseURL && context.resources.some(resource => resource.isLocalCandidate)) {
    const first = context.resources.find(resource => resource.isLocalCandidate);
    issues.push(createIssue(
      context,
      "resource-base-unavailable",
      "info",
      first.startOffset,
      first.endOffset,
      { path: first.path }
    ));
  }
  return deduplicateIssues(issues);
}

async function inspectResourceAvailability(context, options) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== "function") return [];

  const candidates = context.resources.filter(resource => (
    resource.resolvedURL && !resource.problemCode && !resource.isRemote
  ));
  const issues = [];
  let nextIndex = 0;
  const workerCount = Math.min(MAX_PARALLEL_REQUESTS, candidates.length);

  async function checkNextResource() {
    while (nextIndex < candidates.length) {
      const resource = candidates[nextIndex];
      nextIndex += 1;
      throwIfAborted(options.signal);

      try {
        const response = await fetchImpl(resource.resolvedURL, {
          method: "HEAD",
          cache: "no-store",
          signal: options.signal,
        });
        if (response.ok) continue;
        const code = response.status === 403
          ? "resource-forbidden"
          : response.status === 404
            ? "resource-missing"
            : "resource-unreadable";
        issues.push(createIssue(
          context,
          code,
          "error",
          resource.startOffset,
          resource.endOffset,
          { path: resource.path, status: response.status }
        ));
      } catch (error) {
        if (isAbortError(error) || options.signal?.aborted) throw error;
        issues.push(createIssue(
          context,
          "resource-unreadable",
          "error",
          resource.startOffset,
          resource.endOffset,
          { path: resource.path }
        ));
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => checkNextResource()));
  return issues;
}

function collectHTMLResources(source) {
  const resources = [];
  const seen = new Set();
  const tokens = scanHTMLTags(source);
  const push = (path, kind, startOffset, endOffset) => {
    const normalizedPath = String(path || "").trim();
    if (!normalizedPath || normalizedPath.startsWith("#")) return;
    const key = `${kind}:${normalizedPath}`;
    if (seen.has(key)) return;
    seen.add(key);
    resources.push({ path: normalizedPath, kind, startOffset, endOffset });
  };

  for (const token of tokens) {
    if (token.isClosing || token.isUnterminated) continue;
    for (const attribute of token.attributes) {
      if (attribute.value === null) continue;
      if (token.name === "base" && attribute.name === "href") {
        push(attribute.value, "base", attribute.valueStart, attribute.valueEnd);
      } else if (RESOURCE_ATTRIBUTES.has(attribute.name)) {
        push(attribute.value, resourceKind(token.name, attribute.name), attribute.valueStart, attribute.valueEnd);
      } else if (attribute.name === "srcset") {
        collectSrcsetResources(attribute).forEach(resource => push(
          resource.path,
          "image",
          resource.startOffset,
          resource.endOffset
        ));
      } else if (attribute.name === "style") {
        collectCSSResources(attribute.value, attribute.valueStart).forEach(resource => push(
          resource.path,
          "style",
          resource.startOffset,
          resource.endOffset
        ));
      }
    }
  }

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.isClosing || token.name !== "style") continue;
    const closingToken = tokens.slice(index + 1).find(candidate => (
      candidate.isClosing && candidate.name === "style"
    ));
    if (!closingToken) continue;
    const css = source.slice(token.end, closingToken.start);
    const cssOffset = token.end;
    collectCSSResources(css, cssOffset).forEach(resource => push(
      resource.path,
      "style",
      resource.startOffset,
      resource.endOffset
    ));
  }
  return resources;
}

function collectSrcsetResources(attribute) {
  const resources = [];
  const value = String(attribute.value || "");
  let cursor = 0;
  while (cursor < value.length) {
    while (cursor < value.length && /[\s,]/u.test(value[cursor])) cursor += 1;
    if (cursor >= value.length) break;

    const pathStart = cursor;
    const isEmbeddedData = value.slice(cursor, cursor + 5).toLowerCase() === "data:";
    while (
      cursor < value.length
      && !/\s/u.test(value[cursor])
      && (isEmbeddedData || value[cursor] !== ",")
    ) {
      cursor += 1;
    }
    const path = value.slice(pathStart, cursor);
    if (path) {
      resources.push({
        path,
        startOffset: attribute.valueStart + pathStart,
        endOffset: attribute.valueStart + cursor,
      });
    }
    while (cursor < value.length && value[cursor] !== ",") cursor += 1;
    if (value[cursor] === ",") cursor += 1;
  }
  return resources;
}

function collectCSSResources(css, sourceOffset) {
  const resources = [];
  const ranges = new Set();
  const pushMatch = (path, localStart) => {
    const trimmed = String(path || "").trim();
    if (!trimmed) return;
    const startOffset = sourceOffset + localStart + path.indexOf(trimmed);
    const key = `${startOffset}:${trimmed}`;
    if (ranges.has(key)) return;
    ranges.add(key);
    resources.push({ path: trimmed, startOffset, endOffset: startOffset + trimmed.length });
  };

  const urlPattern = /url\(\s*(?:(["'])(.*?)\1|([^)'"\s][^)]*?))\s*\)/giu;
  for (const match of String(css || "").matchAll(urlPattern)) {
    const path = match[2] ?? match[3] ?? "";
    pushMatch(path, (match.index || 0) + match[0].indexOf(path));
  }
  const importPattern = /@import\s+(["'])(.*?)\1/giu;
  for (const match of String(css || "").matchAll(importPattern)) {
    const path = match[2] || "";
    pushMatch(path, (match.index || 0) + match[0].indexOf(path));
  }
  return resources;
}

function classifyResource(resource, baseURL, localRoot) {
  const path = resource.path;
  const result = {
    ...resource,
    isLocalCandidate: isLocalCandidate(path),
    isRemote: false,
    problemCode: "",
    resolvedURL: null,
  };
  if (!result.isLocalCandidate) {
    result.isRemote = true;
    return result;
  }
  if (/^(?:file:|[A-Za-z]:[\\/])/iu.test(path)) {
    result.problemCode = "resource-file-url";
    return result;
  }
  if (path.startsWith("~/")) {
    result.problemCode = "resource-home-shortcut";
    return result;
  }
  if (path.includes("\\")) {
    result.problemCode = "resource-backslash";
    return result;
  }
  if (!baseURL) return result;

  const resolvedURL = normalizedURL(path, baseURL);
  if (!resolvedURL) {
    result.problemCode = "resource-invalid-url";
    return result;
  }
  if (!localRoot || resolvedURL.origin !== localRoot.origin) {
    result.isRemote = true;
    result.resolvedURL = resolvedURL;
    return result;
  }
  if (!pathIsInsideRoot(resolvedURL.pathname, localRoot.path)) {
    result.problemCode = "resource-outside-folder";
    return result;
  }
  result.resolvedURL = resolvedURL;
  return result;
}

function isLocalCandidate(path) {
  if (!path || path.startsWith("//")) return false;
  if (/^(?:https?:|data:|blob:|mailto:|tel:|javascript:|about:)/iu.test(path)) return false;
  return true;
}

function normalizedURL(value, baseURL) {
  try {
    return baseURL ? new URL(String(value || ""), baseURL) : new URL(String(value || ""));
  } catch {
    return null;
  }
}

function pathIsInsideRoot(path, rootPath) {
  const normalizedRoot = rootPath.endsWith("/") ? rootPath : `${rootPath}/`;
  return path === rootPath || path.startsWith(normalizedRoot);
}

function previewRootPath(path) {
  const match = String(path || "").match(/^(.*\/__preview-root__\/[^/]+\/)/u);
  return match?.[1] || path;
}

function resourceKind(tagName, attributeName) {
  if (attributeName === "poster") return "image";
  if (attributeName === "data") return "file";
  if (attributeName === "href") return tagName === "link" ? "style" : "document";
  if (["img", "source", "track", "video", "audio", "input"].includes(tagName)) return "media";
  return tagName === "script" ? "script" : "document";
}

function collectLineStarts(source) {
  const starts = [0];
  for (let index = 0; index < source.length; index += 1) {
    if (source.charCodeAt(index) === 10) starts.push(index + 1);
  }
  return starts;
}

function createIssue(context, code, severity, startOffset, endOffset, values) {
  const safeStart = Math.max(0, Math.min(context.source.length, Number(startOffset) || 0));
  const safeEnd = Math.max(safeStart + 1, Math.min(context.source.length, Number(endOffset) || safeStart + 1));
  const line = lineForOffset(context.lineStarts, safeStart);
  const lineEnd = context.source.indexOf("\n", safeStart);
  return {
    id: `${code}:${safeStart}:${safeEnd}`,
    code,
    severity,
    startOffset: safeStart,
    endOffset: safeEnd,
    line,
    excerpt: context.source.slice(context.lineStarts[line - 1], lineEnd < 0 ? context.source.length : lineEnd).trim().slice(0, 180),
    values,
  };
}

function lineForOffset(lineStarts, offset) {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (lineStarts[middle] <= offset) low = middle + 1;
    else high = middle - 1;
  }
  return Math.max(0, high) + 1;
}

function deduplicateIssues(issues) {
  const seen = new Set();
  return issues.filter(issue => {
    const key = `${issue.code}:${issue.startOffset}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function severityRank(issue) {
  if (issue.severity === "error") return 0;
  if (issue.severity === "warning") return 1;
  return 2;
}

function isAbortError(error) {
  return error?.name === "AbortError";
}

function throwIfAborted(signal) {
  if (!signal?.aborted) return;
  const error = new Error("HTML resource inspection was cancelled");
  error.name = "AbortError";
  throw error;
}
