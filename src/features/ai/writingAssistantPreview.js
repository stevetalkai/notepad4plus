// Fixed main WritingAssistantSheet text preview (614-641): at most 6,000
// characters and 120 lines, each line cut at 140 characters with " ...".
// Copying a report still copies the full text.
export function previewText(text, { maxCharacters = 6000, maxLines = 120, maxLineLength = 140 } = {}) {
  let truncated = text.length > maxCharacters;
  const lines = text.slice(0, maxCharacters).split(/\r\n|\r|\n/);
  if (lines.length > maxLines) truncated = true;
  const shown = lines.slice(0, maxLines).map(line => {
    if ([...line].length <= maxLineLength) return line;
    truncated = true;
    return `${[...line].slice(0, maxLineLength).join('')} ...`;
  });
  return { text: shown.join('\n'), truncated };
}
