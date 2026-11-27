// Fixed main updateHumanizerDiagnosticDecorations (App.jsx 1929-1988): mark
// local findings in the primary editor with a highlight, a glyph and a hover;
// any edit or a model switch clears them.
import { t } from '../../i18n/zh-Hans.js';
import { humanizerCategoryKey } from './humanizer.js';

const MAX_DECORATIONS = 200;

export function createHumanizerDecorations(session, split, translate = t) {
  let collection = null, listeners = [];
  const clear = () => {
    collection?.clear?.();
    collection = null;
    listeners.forEach(listener => listener.dispose?.());
    listeners = [];
  };
  const publish = (documentId, findings) => {
    clear();
    if (!findings?.length) return;
    const entry = session.entries.get(documentId);
    const target = split.resolveTarget?.(documentId);
    const editor = target?.editor, model = entry?.buffer;
    if (!editor || !model || editor.getModel?.() !== model || model.isDisposed?.()) return;
    const lineCount = model.getLineCount();
    const decorations = findings.slice(0, MAX_DECORATIONS).filter(finding => finding.line >= 1 && finding.line <= lineCount).map(finding => {
      const maxColumn = model.getLineMaxColumn(finding.line);
      const startColumn = Math.min(Math.max(1, finding.startColumn), maxColumn);
      const endColumn = Math.min(Math.max(startColumn, finding.endColumn), maxColumn);
      const message = translate('app.humanizer_issue_marker_placeholder',
        { category: translate(humanizerCategoryKey(finding.category)), marker: finding.marker });
      return { range: { startLineNumber: finding.line, startColumn, endLineNumber: finding.line, endColumn },
        options: { inlineClassName: 'humanizer-diagnostic-highlight', glyphMarginClassName: 'humanizer-diagnostic-glyph',
          hoverMessage: { value: `**${message}**\n\n${translate('app.humanizer_generic_suggestion')}` },
          stickiness: 1 /* NeverGrowsWhenTypingAtEdges */ } };
    });
    collection = editor.createDecorationsCollection(decorations);
    listeners = [model.onDidChangeContent(clear), editor.onDidChangeModel(clear)];
  };
  return { publish, clear };
}
