// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/previewErrors.js.
const ERROR_KINDS = new Set(["runtime", "promise", "resource"]);

export function normalizeHTMLPreviewError(value) {
  if (!value || typeof value !== "object") return null;
  const kind = ERROR_KINDS.has(value.kind) ? value.kind : "runtime";
  const message = String(value.message || "").trim();
  if (!message) return null;

  const issue = {
    kind,
    message: message.slice(0, 500),
    resourceURL: safeText(value.resourceURL, 1000),
    sourceURL: safeText(value.sourceURL, 1000),
    line: positiveInteger(value.line),
    column: positiveInteger(value.column),
    startOffset: nonNegativeInteger(value.startOffset),
    endOffset: nonNegativeInteger(value.endOffset),
    count: 1,
  };
  issue.id = [
    issue.kind,
    issue.message,
    issue.resourceURL,
    issue.sourceURL,
    issue.line ?? "",
    issue.column ?? "",
    issue.startOffset ?? "",
  ].join(":");
  return issue;
}

export function mergeHTMLPreviewError(errors, value, limit = 100) {
  const issue = normalizeHTMLPreviewError(value);
  const current = Array.isArray(errors) ? errors : [];
  if (!issue) return current;

  const existing = current.find(item => item.id === issue.id);
  const next = existing
    ? { ...existing, count: Math.max(1, Number(existing.count) || 1) + 1 }
    : issue;
  const maximum = Math.max(1, Number.isInteger(limit) ? limit : 100);
  return [next, ...current.filter(item => item.id !== issue.id)].slice(0, maximum);
}

function safeText(value, limit) {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function nonNegativeInteger(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 ? number : null;
}
