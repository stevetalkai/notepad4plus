export const SEARCH_RESULT_ROW_HEIGHT = 64;

export function searchResultWindow(length, scrollTop, viewportHeight, overscan = 4) {
  const first = Math.max(0, Math.floor(scrollTop / SEARCH_RESULT_ROW_HEIGHT) - overscan);
  const end = Math.min(length, first + Math.ceil(viewportHeight / SEARCH_RESULT_ROW_HEIGHT) + overscan * 2);
  return { first: Math.min(first, length), end };
}

function splitsSurrogate(text, offset) {
  return offset > 0 && offset < text.length
    && /[\uD800-\uDBFF]/.test(text[offset - 1]) && /[\uDC00-\uDFFF]/.test(text[offset]);
}

export function searchResultPreview(match) {
  const text = match.lineText || ' ';
  const start = Math.max(0, Math.min(match.startColumn - 1 - (match.previewColumnOffset ?? 0), text.length));
  const end = Math.min(text.length, Math.max(start + 1, match.endColumn - 1 - (match.previewColumnOffset ?? 0)));
  // Swift's NSRange conversion rejects offsets inside an emoji's UTF-16 pair.
  if (end <= start || splitsSurrogate(text, start) || splitsSurrogate(text, end)) return { before: text, match: '', after: '' };
  return { before: text.slice(0, start), match: text.slice(start, end), after: text.slice(end) };
}

export function searchResultsText(results, translate) {
  const title = translate('app.search_results_current_file');
  const summary = results.isTruncated
    ? translate('app.placeholder_results_showing_first_placeholder_only', { count: results.totalMatches, shown: results.matches.length })
    : translate('app.placeholder_results', { count: results.totalMatches });
  const rows = results.matches.map(match => translate('app.line_placeholder_col_placeholder_2', {
    line: match.lineNumber, start: match.startColumn, end: Math.max(match.startColumn, match.endColumn - 1), text: match.lineText,
  }));
  return rows.length ? [title, summary, '', ...rows].join('\n') : [title, summary].join('\n');
}

export function searchResultAtTextOffset(text, offset, matches) {
  const line = text.slice(0, Math.max(0, offset)).split('\n').length - 1;
  return matches[line - 3] ?? null;
}
