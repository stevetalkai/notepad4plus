import { markdownModelVersion } from '../markdownPreview/markdownPreviewTarget.js';

export function isMarkdownEditingEntry(entry) {
  const model = entry?.buffer;
  return !!model && !model.isDisposed?.() && ['markdown', 'mdx'].includes(model.requestedLanguage ?? model.getLanguageId?.());
}
export function primaryMarkdownEditingEntry(session) {
  if (session.disposed || session.restoring) return null;
  const entry = session.entries.get(session.activeId);
  return isMarkdownEditingEntry(entry) ? entry : null;
}

export const emptySelection = range => !range || (range.startLineNumber === range.endLineNumber && range.startColumn === range.endColumn);
export const selectionSignature = editor => JSON.stringify((editor.getSelections?.() ?? [editor.getSelection?.()]).filter(Boolean)
  .map(({ startLineNumber, startColumn, endLineNumber, endColumn }) => [startLineNumber, startColumn, endLineNumber, endColumn]));

export function captureMarkdownTarget(session, split) {
  const entry = primaryMarkdownEditingEntry(session), editor = split.primaryEditor.current;
  if (!entry || !editor || editor.getModel?.() !== entry.buffer) return null;
  const model = entry.buffer;
  return { documentId: session.activeId, entry, editor, model, version: markdownModelVersion(model),
    source: model.getValue(), path: entry.metadata.path, selectionSignature: selectionSignature(editor) };
}

export function markdownTargetCurrent(target, session, split, { selection = false } = {}) {
  return !!target && !session.disposed && !session.restoring && session.activeId === target.documentId
    && session.entries.get(target.documentId) === target.entry && primaryMarkdownEditingEntry(session) === target.entry
    && split.primaryEditor.current === target.editor && target.editor.getModel?.() === target.model
    && target.entry.buffer === target.model && !target.model.isDisposed?.()
    && target.entry.metadata.path === target.path && markdownModelVersion(target.model) === target.version
    && (!selection || selectionSignature(target.editor) === target.selectionSignature);
}

export function markdownSelectionOptions(editor, model, line, column) {
  const selections = (editor.getSelections?.() ?? [editor.getSelection?.()]).filter(Boolean);
  const nonempty = selections.filter(range => !emptySelection(range));
  const textRanges = nonempty.map(range => {
    let endLineNumber = range.endLineNumber, endColumn = range.endColumn;
    if (endColumn === 1 && endLineNumber > range.startLineNumber) {
      endLineNumber--; endColumn = model.getLineMaxColumn(endLineNumber);
    }
    return { startOffset: model.getOffsetAt({ lineNumber: range.startLineNumber, column: range.startColumn }),
      endOffset: model.getOffsetAt({ lineNumber: endLineNumber, column: endColumn }) };
  });
  return { cursorLine: line, cursorColumn: column,
    selectionLineRange: nonempty.length ? { startLine: Math.min(...nonempty.map(range => range.startLineNumber)),
      endLine: Math.max(...nonempty.map(range => range.endLineNumber - (range.endColumn === 1 && range.endLineNumber > range.startLineNumber ? 1 : 0))) }
      : { startLine: line, endLine: line },
    textRanges, selectedText: nonempty.length ? model.getValueInRange(nonempty[0]) : '' };
}

export function positionMarkdownContext(editor, model, line, column) {
  const touches = (editor.getSelections?.() ?? [editor.getSelection?.()]).filter(Boolean)
    .some(range => !emptySelection(range) && range.startLineNumber <= line && range.endLineNumber >= line);
  if (!touches) editor.setPosition({ lineNumber: line, column: Math.max(1, Math.min(column, model.getLineMaxColumn(line))) });
}

export function markdownActionLayout(editor, position, selection = false) {
  const dom = editor.getDomNode?.(), visible = editor.getScrolledVisiblePosition?.(position);
  if (!dom || !visible) return null;
  const rect = dom.getBoundingClientRect(), height = dom.clientHeight || rect.height, width = dom.clientWidth || rect.width;
  const buttonHeight = selection ? 32 : 24;
  const rawTop = selection ? (visible.top - buttonHeight - 6 >= 4 ? visible.top - buttonHeight - 6 : visible.top + visible.height + 6)
    : Math.round(visible.top + (visible.height - buttonHeight) / 2);
  if (!selection && (rawTop < -buttonHeight || rawTop > height)) return null;
  return { top: Math.max(4, Math.min(rawTop, height - buttonHeight - 4)),
    ...(selection ? { left: Math.max(8, Math.min(Math.round(visible.left), width - 280 - 8)) } : {}) };
}
