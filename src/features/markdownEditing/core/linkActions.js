// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/markdown/actions.js.
// Original Markdown link scanning, title escaping and insertion/editing.
import { normalizeTextRanges } from "./textRanges.js";

export function markdownLinkAtColumn(lineText, column) {
  const line = String(lineText || "");
  const targetIndex = Number.isInteger(column)
    ? Math.max(0, Math.min(line.length, column - 1))
    : -1;
  if (targetIndex < 0) {
    return null;
  }

  let searchIndex = 0;
  while (searchIndex < line.length) {
    const start = line.indexOf("[", searchIndex);
    if (start === -1) {
      break;
    }

    const titleEnd = findMarkdownLinkTitleEnd(line, start + 1);
    if (titleEnd === -1 || titleEnd === start + 1 || line[titleEnd + 1] !== "(") {
      searchIndex = start + 1;
      continue;
    }

    const urlStart = titleEnd + 2;
    const urlEnd = findMarkdownLinkUrlEnd(line, urlStart);
    if (urlEnd === -1 || urlEnd === urlStart) {
      searchIndex = start + 1;
      continue;
    }

    const end = urlEnd + 1;
    if (targetIndex >= start && targetIndex <= end) {
      return {
        start,
        end,
        title: line.slice(start + 1, titleEnd),
        url: line.slice(urlStart, urlEnd),
        markdown: line.slice(start, end),
      };
    }

    searchIndex = end;
  }
  return null;
}

function findMarkdownLinkTitleEnd(line, startIndex) {
  for (let index = startIndex; index < line.length; index += 1) {
    const char = line[index];
    if (char === "\n") {
      return -1;
    }
    if (char === "\\" && index + 1 < line.length) {
      index += 1;
      continue;
    }
    if (char === "]") {
      return index;
    }
  }
  return -1;
}

function findMarkdownLinkUrlEnd(line, startIndex) {
  let depth = 0;
  for (let index = startIndex; index < line.length; index += 1) {
    const char = line[index];
    if (char === "\n") {
      return -1;
    }
    if (char === "\\" && index + 1 < line.length) {
      index += 1;
      continue;
    }
    if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      if (depth === 0) {
        return index;
      }
      depth -= 1;
    }
  }
  return -1;
}

export function insertMarkdownLink(source, options = {}) {
  const url = String(options.linkURL || "").trim();
  if (!url) {
    return source;
  }

  const text = String(source || "");
  const ranges = normalizeTextRanges(options.textRanges);
  if (ranges.length > 0) {
    let updated = text;
    for (const range of ranges) {
      const selected = updated.slice(range.startOffset, range.endOffset);
      const title = String(options.linkTitle || selected || "Link").trim() || "Link";
      const replacement = formatMarkdownLink(title, url);
      updated = `${updated.slice(0, range.startOffset)}${replacement}${updated.slice(range.endOffset)}`;
    }
    return updated;
  }

  const lines = text.split(/\r?\n/u);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lineNumber = Number(options.cursorLine || options.lineNumber || options.selectionLineRange?.startLine);
  if (!Number.isInteger(lineNumber) || lineNumber < 1 || lineNumber > lines.length) {
    return source;
  }

  const index = lineNumber - 1;
  const line = lines[index] || "";
  const column = Number.isInteger(options.cursorColumn) ? options.cursorColumn : line.length + 1;
  const insertIndex = Math.max(0, Math.min(line.length, column - 1));
  const title = String(options.linkTitle || "Link").trim() || "Link";
  const replacement = formatMarkdownLink(title, url);
  lines[index] = `${line.slice(0, insertIndex)}${replacement}${line.slice(insertIndex)}`;
  return lines.join(eol);
}

export function editMarkdownLink(source, options = {}) {
  const url = String(options.linkURL || "").trim();
  if (!url) {
    return source;
  }

  const text = String(source || "");
  const lines = text.split(/\r?\n/u);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lineNumber = Number(options.cursorLine || options.lineNumber || options.selectionLineRange?.startLine);
  if (!Number.isInteger(lineNumber) || lineNumber < 1 || lineNumber > lines.length) {
    return source;
  }

  const index = lineNumber - 1;
  const line = lines[index] || "";
  const link = markdownLinkAtColumn(line, options.cursorColumn);
  if (!link) {
    return source;
  }

  const title = String(options.linkTitle || link.title || "Link").trim() || "Link";
  const replacement = formatMarkdownLink(title, url);
  lines[index] = `${line.slice(0, link.start)}${replacement}${line.slice(link.end)}`;
  return lines.join(eol);
}

function formatMarkdownLink(title, url) {
  return `[${escapeMarkdownLinkTitle(title)}](${url})`;
}

function escapeMarkdownLinkTitle(title) {
  return String(title || "").replace(/\]/gu, "\\]");
}
