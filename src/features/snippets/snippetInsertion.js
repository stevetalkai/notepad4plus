import { isEditorTargetValid } from '../split/editorTarget.js';
import { buildPasteEdits } from '../editor/columnBlockPaste.js';
import { expandedSnippetContent } from './snippetVariables.js';

export function snippetInsertion({ session, target, content, now = new Date() }) {
  if (!isEditorTargetValid(session, target)) throw { code: 'editorUnavailable' };
  const { documentId, editor } = target;
  const entry = session.entries.get(documentId);
  if (entry.metadata.readOnlyInEditor || editor.getRawOptions?.().readOnly) throw { code: 'editorUnavailable' };
  if (entry.metadata.saving || session.saves?.has(documentId) || session.diskReads?.has(documentId)) {
    throw { code: 'documentBusy' };
  }
  const text = expandedSnippetContent(content, now);
  const focus = () => { if (editor.hasTextFocus?.() !== true) editor.focus(); };
  if (!text) { focus(); return true; }
  const selections = editor.getSelections?.() ?? [editor.getSelection?.()].filter(Boolean);
  if (!selections.length) { focus(); return true; }
  // No clipboard flags: every cursor/column range receives the whole snippet.
  const edits = buildPasteEdits(selections, text, { model: entry.buffer });
  editor.pushUndoStop();
  try {
    if (editor.executeEdits('snippet-insert', edits) === false) throw { code: 'editorUnavailable' };
  } finally { editor.pushUndoStop(); }
  focus();
  session.startEditing(documentId);
  return true;
}
