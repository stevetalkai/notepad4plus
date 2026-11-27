import { withAutoSavePaused } from '../documents/saveOperations.js';
import { detectLineEnding } from '../documents/lineEndings.js';
import { isScriptInputCurrent } from './scriptInputSnapshot.js';

// Source: main applyDocumentEdit uses the existing model and one undo group.
// The Tauri formatting wrapper includes an EOL change in that same group.
export function scriptApplyError({ session, input, getTarget, getBlocked = () => false }) {
  if (!isScriptInputCurrent(session, input, getTarget(input))) return { code: 'scriptInputChanged' };
  if (getBlocked() || session.fileRenamePending || input.entry.metadata.saving
    || session.saves.has(input.documentId) || session.diskReads.has(input.documentId)) return { code: 'documentBusy' };
  if (input.entry.metadata.readOnlyInEditor) return { code: 'editorUnavailable' };
  if (typeof input.model.replaceUndoable !== 'function') return { code: 'editorUnavailable' };
  return null;
}

export async function applyScriptPreview({ session, preview, getTarget, getBlocked, isCurrent = () => true,
  onApplying = () => {} }) {
  const input = preview?.inputSnapshot;
  const check = () => !preview?.valid || !isCurrent() ? { code: 'scriptInputChanged' }
    : scriptApplyError({ session, input, getTarget, getBlocked });
  const initial = check();
  if (initial) return { applied: false, reason: initial.code, error: initial };
  return withAutoSavePaused(session, () => {
    const error = check();
    if (error) return { applied: false, reason: error.code, error };
    if (preview.modified === input.text) return { applied: false, reason: 'unchanged' };
    onApplying(true);
    try {
      // Reentrant subscribers can change the target when an applying flag publishes.
      const lastCheck = check();
      if (lastCheck) return { applied: false, reason: lastCheck.code, error: lastCheck };
      const ending = detectLineEnding(preview.modified);
      input.entry.nextLineEnding = ending;
      input.model.replaceUndoable(preview.modified, ending);
      return { applied: true, documentId: input.documentId };
    } finally {
      input.entry.nextLineEnding = null;
      onApplying(false);
    }
  });
}
