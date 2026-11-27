// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/markdown/actions.js.
// Original bold/italic wrapping for selections or the current line.
import { normalizeTextRanges } from "./textRanges.js";

export function toggleInlineWrapper(source, options, marker) {
  const text = String(source || "");
  const ranges = normalizeTextRanges(options.textRanges);
  if (ranges.length > 0) {
    let updated = text;
    for (const range of ranges) {
      const selected = updated.slice(range.startOffset, range.endOffset);
      const replacement = toggleWrappedText(selected, marker);
      updated = `${updated.slice(0, range.startOffset)}${replacement}${updated.slice(range.endOffset)}`;
    }
    return updated;
  }

  const lineNumber = Number(options.cursorLine || options.lineNumber || options.selectionLineRange?.startLine);
  if (!Number.isInteger(lineNumber) || lineNumber < 1) {
    return source;
  }

  const lines = text.split(/\r?\n/u);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const index = lineNumber - 1;
  if (index < 0 || index >= lines.length) {
    return source;
  }

  const line = lines[index];
  const leadingLength = line.match(/^\s*/u)?.[0]?.length || 0;
  const trailingLength = line.match(/\s*$/u)?.[0]?.length || 0;
  const end = Math.max(leadingLength, line.length - trailingLength);
  const body = line.slice(leadingLength, end);
  if (!body) {
    lines[index] = `${line.slice(0, leadingLength)}${marker}${marker}${line.slice(end)}`;
  } else {
    lines[index] = `${line.slice(0, leadingLength)}${toggleWrappedText(body, marker)}${line.slice(end)}`;
  }
  return lines.join(eol);
}

function toggleWrappedText(text, marker) {
  if (text.startsWith(marker) && text.endsWith(marker) && text.length >= marker.length * 2) {
    return text.slice(marker.length, text.length - marker.length);
  }
  return `${marker}${text}${marker}`;
}
