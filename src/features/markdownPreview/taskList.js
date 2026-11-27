// Source: fixed main de52d696; preserve its Markdown behavior.
const TASK_MARKER_REGEX = /^(\s*[-+*]\s+\[)( |x|X)(\]\s.*)$/u;
const TASK_CHECKBOX_SELECTOR = 'input[type="checkbox"][data-markdown-task-checkbox="true"]';

export function toggleMarkdownTaskMarker(lineText) {
  const text = String(lineText ?? "");
  const match = text.match(TASK_MARKER_REGEX);
  if (!match) {
    return null;
  }

  const nextMarker = match[2] === " " ? "x" : " ";
  return `${match[1]}${nextMarker}${match[3]}`;
}

export function shouldRevealMarkdownTaskToggleLine({ syncEnabled } = {}) {
  return syncEnabled !== true;
}

export function sourceLineFromTaskCheckboxTarget(target, preview) {
  const checkbox = target?.closest?.(TASK_CHECKBOX_SELECTOR);
  if (!checkbox || !preview?.contains?.(checkbox)) {
    return null;
  }

  const listItem = checkbox.closest?.("li[data-source-line]");
  if (!listItem || !preview.contains(listItem)) {
    return null;
  }

  const line = Number(listItem.dataset.sourceLine);
  return Number.isInteger(line) && line > 0 ? line : null;
}
