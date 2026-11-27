// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/markdown/actions.js.
// Original heading, task, quote, list and fenced-language edits.
export function setHeadingDepth(lines, index, depth) {
  if (!Number.isInteger(depth) || depth < 1 || depth > 6) {
    return false;
  }
  const line = lines[index] || "";
  const match = line.match(/^(\s{0,3})(#{1,6})(\s+|$)(.*)$/u);
  const leading = match?.[1] || line.match(/^(\s*)/u)?.[1] || "";
  const content = match ? match[4] : stripBlockPrefix(line).trim();
  lines[index] = `${leading}${"#".repeat(depth)} ${content}`;
  return true;
}

export function toggleTaskMarker(lines, index) {
  const range = taskMarkerRange(lines[index] || "");
  if (!range) return false;

  const line = lines[index];
  const current = line.slice(range.start, range.end).toLowerCase();
  const next = current.includes("x") ? "[ ]" : "[x]";
  lines[index] = `${line.slice(0, range.start)}${next}${line.slice(range.end)}`;
  return true;
}

export function taskMarkerRange(line) {
  const match = /^(\s*(?:[-+*]|\d+[.)])\s+)(\[[ xX]\])/u.exec(line || "");
  if (!match) return null;
  const start = match[1].length;
  return { start, end: start + match[2].length };
}

export function setFenceLanguage(lines, index, language) {
  const line = lines[index] || "";
  const match = line.match(/^(\s*)(`{3,}|~{3,})(.*)$/u);
  if (!match) {
    return false;
  }
  lines[index] = `${match[1]}${match[2]}${language}`;
  return true;
}

export function applyLineRange(lines, block, options, updateLine, config = {}) {
  const range = lineRangeForAction(lines, block, options);
  let changed = false;
  for (let index = range.start - 1; index <= range.end - 1; index += 1) {
    const isSingleBlankLine = range.start === range.end && !lines[index]?.trim();
    if (
      index < 0 ||
      index >= lines.length ||
      (!lines[index].trim() && !(config.includeSingleBlankLine && isSingleBlankLine))
    ) {
      continue;
    }
    changed = updateLine(index) || changed;
  }
  return changed;
}

export function lineRangeForAction(lines, block, options = {}) {
  const selected = options.selectionLineRange || {};
  let start = Number.isInteger(selected.startLine) ? selected.startLine : block.startLine;
  let end = Number.isInteger(selected.endLine) ? selected.endLine : block.endLine;

  if (!Number.isInteger(start)) start = 1;
  if (!Number.isInteger(end)) end = start;
  if (end < start) [start, end] = [end, start];

  return {
    start: Math.max(1, Math.min(lines.length, start)),
    end: Math.max(1, Math.min(lines.length, end)),
  };
}

export function toggleQuote(lines, range) {
  const indexes = editableLineIndexes(lines, range);
  if (indexes.length === 0) {
    return false;
  }

  const shouldRemove = indexes.every((index) => /^\s{0,3}>\s?/u.test(lines[index]));
  for (const index of indexes) {
    if (shouldRemove) {
      lines[index] = lines[index].replace(/^(\s{0,3})>\s?/u, "$1");
    } else {
      lines[index] = `> ${lines[index]}`;
    }
  }
  return true;
}

export function convertLineRangeToList(lines, range, kind) {
  const indexes = editableLineIndexes(lines, range);
  if (indexes.length === 0) {
    return false;
  }

  indexes.forEach((index, position) => {
    const line = lines[index];
    const leading = line.match(/^\s*/u)?.[0] || "";
    const content = stripBlockPrefix(line).trim();
    const marker = kind === "ordered"
      ? `${position + 1}. `
      : kind === "task"
        ? "- [ ] "
        : "- ";
    lines[index] = `${leading}${marker}${content}`;
  });
  return true;
}

function stripBlockPrefix(line) {
  return String(line || "")
    .replace(/^\s{0,3}>\s?/u, "")
    .replace(/^\s{0,3}#{1,6}\s+/u, "")
    .replace(/^\s*(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/u, "");
}

function nonEmptyLineIndexes(lines, range) {
  const indexes = [];
  for (let index = range.start - 1; index <= range.end - 1; index += 1) {
    if (index >= 0 && index < lines.length && lines[index].trim()) {
      indexes.push(index);
    }
  }
  return indexes;
}

function editableLineIndexes(lines, range) {
  const indexes = nonEmptyLineIndexes(lines, range);
  if (indexes.length > 0 || range.start !== range.end) {
    return indexes;
  }

  const index = range.start - 1;
  return index >= 0 && index < lines.length ? [index] : [];
}
