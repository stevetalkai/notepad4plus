import { markdownModelVersion } from '../markdownPreview/markdownPreviewTarget.js';
import { primaryMarkdownEditingEntry } from '../markdownEditing/markdownEditingContext.js';

export function captureInspectionTarget(session, split) {
  const entry = primaryMarkdownEditingEntry(session), editor = split.primaryEditor.current;
  if (!entry || !editor || editor.getModel?.() !== entry.buffer || split.focusedRole === 'secondary') return null;
  return { documentId: session.activeId, entry, editor, model: entry.buffer,
    version: markdownModelVersion(entry.buffer), path: entry.metadata.path, source: entry.buffer.getValue() };
}

export function validInspectionTarget(session, split, target) {
  return !!target && !session.disposed && !session.restoring && session.activeId === target.documentId
    && primaryMarkdownEditingEntry(session) === target.entry && target.entry.buffer === target.model
    && !target.model.isDisposed?.() && markdownModelVersion(target.model) === target.version
    && target.entry.metadata.path === target.path && split.primaryEditor.current === target.editor
    && target.editor.getModel?.() === target.model;
}

export function inspectionIssueSelection(model, issue) {
  const clamp = (value, min, max) => Math.min(max, Math.max(min, Number(value) || min));
  const line = clamp(issue.line, 1, model.getLineCount()), maxColumn = model.getLineMaxColumn(line);
  const startColumn = clamp(issue.startColumn, 1, maxColumn), endColumn = clamp(issue.endColumn, startColumn, maxColumn);
  return { startLineNumber: line, startColumn, endLineNumber: line, endColumn };
}
