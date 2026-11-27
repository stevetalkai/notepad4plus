import { isEditorTargetValid } from '../split/editorTarget.js';
import { EDITOR_ROLES } from '../split/editorGroups.js';

// Monaco 0.54 CommonFindController.ID / getState / closeFindWidget are provided
// by the findController contribution already imported in editor/runtime.js.
// Closing calls editor.focus(), so close the inactive view first and restore
// the captured view only while its document, model and editor ref still match.
export function closeBuiltinFindWidgets({ session, split, target }) {
  const entry = session.entries.get(target?.documentId);
  let invalidated = false;
  const observers = [];
  const documentId = role => role === 'primary' ? session.activeId : split[`${role}Id`];
  const valid = captured => !invalidated && !split.disposed && !captured.editor?.isDisposed?.()
    && split.reference(captured.role)?.current === captured.editor
    && documentId(captured.role) === captured.documentId
    && session.entries.get(captured.documentId) === captured.entry
    && isEditorTargetValid(session, captured);
  const original = { ...target, entry };
  try {
    if (!valid(original)) return false;
    observers.push(original.editor.onDidChangeModel?.(() => { invalidated = true; }),
      original.editor.onDidDispose?.(() => { invalidated = true; }));
    const captured = EDITOR_ROLES.map(role => ({ role, documentId: documentId(role),
      editor: split.reference(role)?.current, model: split.reference(role)?.current?.getModel(),
      entry: session.entries.get(documentId(role)) }));
    captured.sort((left, right) => Number(left.editor === target.editor) - Number(right.editor === target.editor));
    let closed = false;
    for (const view of captured) {
      if (!valid(original)) return false;
      if (!valid(view)) continue;
      const find = view.editor.getContribution?.('editor.contrib.findController');
      if (!find?.getState?.().isRevealed) continue;
      if (typeof find.closeFindWidget !== 'function') return false;
      find.closeFindWidget(); closed = true;
    }
    if (!valid(original)) return false;
    if (closed) {
      if (!split.onFocus(original.role) || !valid(original)) return false;
      original.editor.focus();
    }
    return valid(original) && split.focusedRole === original.role;
  } catch { return false; }
  finally { observers.forEach(observer => observer?.dispose()); }
}
