export const FULLWIDTH_MAX_LENGTH = 300000;
export const FULLWIDTH_MAX_DECORATIONS = 5000;
const punctuation = /[\u3000\u3001-\u303F\uFF01-\uFF0F\uFF1A-\uFF20\uFF3B-\uFF40\uFF5B-\uFF65]/gu;
const textLanguages = new Set(['plaintext', 'markdown', 'mdx']);

export function fullwidthEnabled(preferences = {}, language) {
  return preferences.highlightFullwidthPunctuation === true
    && (preferences.fullwidthPunctuationHighlightScope === 'all' || !textLanguages.has(language));
}

export function fullwidthRanges(text) {
  if (text.length > FULLWIDTH_MAX_LENGTH) return [];
  const ranges = [];
  punctuation.lastIndex = 0;
  for (let match = punctuation.exec(text); match && ranges.length < FULLWIDTH_MAX_DECORATIONS; match = punctuation.exec(text)) {
    ranges.push({ start: match.index, end: match.index + match[0].length,
      className: match[0] === '\u3000' ? 'fullwidth-space-highlight' : 'fullwidth-punctuation-highlight' });
  }
  return ranges;
}

// Each editor owns its decorations, including when both panes share a model.
export function installFullwidthHighlight(editor, getPreferences, timers = globalThis) {
  let timeout;
  let disposed = false;
  const decorations = editor.createDecorationsCollection();
  const clear = () => { if (timeout !== undefined) timers.clearTimeout(timeout); timeout = undefined; decorations.clear(); };
  const refresh = () => {
    if (disposed) return;
    if (timeout !== undefined) timers.clearTimeout(timeout);
    timeout = undefined;
    const model = editor.getModel();
    if (!model || model.isDisposed() || !fullwidthEnabled(getPreferences(), model.getLanguageId())
      || model.getValueLength() > FULLWIDTH_MAX_LENGTH) { decorations.clear(); return; }
    timeout = timers.setTimeout(() => {
      timeout = undefined;
      if (disposed || model.isDisposed() || editor.getModel() !== model
        || !fullwidthEnabled(getPreferences(), model.getLanguageId()) || model.getValueLength() > FULLWIDTH_MAX_LENGTH) return;
      decorations.set(fullwidthRanges(model.getValue()).map(({ start, end, className }) => {
        const from = model.getPositionAt(start), to = model.getPositionAt(end);
        return { range: { startLineNumber: from.lineNumber, startColumn: from.column,
          endLineNumber: to.lineNumber, endColumn: to.column }, options: { inlineClassName: className } };
      }));
    }, 120);
  };
  const subscriptions = [editor.onDidChangeModel(refresh), editor.onDidChangeModelContent(refresh),
    editor.onDidChangeModelLanguage(refresh)];
  refresh();
  return { refresh, dispose() { disposed = true; clear(); subscriptions.forEach((item) => item.dispose()); } };
}
