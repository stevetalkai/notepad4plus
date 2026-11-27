// Fixed main requestSelectionSnapshot / preparedAIApplication / applyAIResult
// (EditorViewModel.swift 1703-1779, 2547-2566, 3078-3102, 8800-8811). A
// request is bound to the document and its full text at the time it started;
// applying is refused when that document closed or its text changed.
import { withAutoSavePaused } from '../documents/saveOperations.js';
import { detectLineEnding } from '../documents/lineEndings.js';

const emptyRange = range => range.startLineNumber === range.endLineNumber && range.startColumn === range.endColumn;

/** Capture the focused group's document and selection before starting a request. */
export function captureAISnapshot(session, split, capturedTarget) {
  const focused = capturedTarget ?? split.resolveTarget?.();
  if (focused?.role?.startsWith('comparison-') && !focused.documentId) return null;
  const documentId = focused?.documentId ?? session.activeId;
  const entry = session.entries.get(documentId);
  if (!entry || capturedTarget && capturedTarget.model !== entry.buffer) return null;
  const target = focused?.documentId === documentId ? focused : split.resolveTarget?.(documentId);
  const editor = target?.documentId === documentId && target.model === entry.buffer ? target.editor : null;
  const model = entry.buffer;
  if (model.streamed) throw { code: 'largeFileAction' };
  const text = model.getValue();
  const selections = (editor?.getSelections?.() ?? []).filter(Boolean);
  const nonEmpty = selections.filter(range => !emptyRange(range));
  let selection = null;
  if (nonEmpty.length === 1) {
    const range = nonEmpty[0];
    const startOffset = model.getOffsetAt({ lineNumber: range.startLineNumber, column: range.startColumn });
    const endOffset = model.getOffsetAt({ lineNumber: range.endLineNumber, column: range.endColumn });
    if (startOffset >= 0 && endOffset > startOffset && endOffset <= text.length) {
      selection = { startOffset, endOffset, text: text.slice(startOffset, endOffset),
        startLine: range.startLineNumber, startColumn: range.startColumn };
    }
  }
  const position = editor?.getPosition?.();
  const cursorOffset = position ? model.getOffsetAt(position) : 0;
  return { documentId, entry, model, text, selection, cursorOffset, multipleSelections: nonEmpty.length > 1,
    title: entry.metadata.name };
}

/** The new full text: the result spliced into the selection, or the result. */
export function updatedDocumentText(snapshot, result) {
  if (!snapshot.selection) return result;
  const { startOffset, endOffset } = snapshot.selection;
  return snapshot.text.slice(0, startOffset) + result + snapshot.text.slice(endOffset);
}

/** 'closed', 'changed' or null when the bound document can still be changed. */
export function aiApplicationProblem(session, application) {
  const entry = session.entries.get(application.documentId);
  if (!entry || entry !== application.entry || entry.buffer.isDisposed?.()) return 'closed';
  if (entry.buffer.getValue() !== application.originalText) return 'changed';
  if (entry.metadata.readOnlyInEditor) return 'closed';
  return null;
}

/** Replaces the whole document in one undo step; works for background tabs too. */
export async function applyAIText(session, application) {
  const problem = aiApplicationProblem(session, application);
  if (problem) return problem;
  return withAutoSavePaused(session, () => {
    const late = aiApplicationProblem(session, application);
    if (late) return late;
    const { entry } = application;
    const ending = detectLineEnding(application.updatedText);
    entry.nextLineEnding = ending;
    try {
      if (typeof entry.buffer.replaceUndoable === 'function') entry.buffer.replaceUndoable(application.updatedText, ending);
      else entry.buffer.setValue(application.updatedText);
    } finally { entry.nextLineEnding = null; }
    return null;
  });
}
