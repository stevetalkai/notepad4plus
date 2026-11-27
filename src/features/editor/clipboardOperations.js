import { buildPasteEdits, columnBlockClipboardPayload } from './columnBlockPaste.js';

const coordinates = [
  'startLineNumber', 'startColumn', 'endLineNumber', 'endColumn',
  'selectionStartLineNumber', 'selectionStartColumn', 'positionLineNumber', 'positionColumn',
];

function selectionsOf(editor) {
  const selections = editor.getSelections?.() ?? [editor.getSelection?.()].filter(Boolean);
  return selections.map((selection) => Object.fromEntries(coordinates
    .filter((key) => selection[key] !== undefined).map((key) => [key, selection[key]])));
}

function isEmpty(range) {
  return range.startLineNumber === range.endLineNumber && range.startColumn === range.endColumn;
}

function sameSelections(left, right) {
  return left.length === right.length && left.every((range, index) =>
    coordinates.every((key) => range[key] === right[index][key]));
}

function isReadOnly(editor, entry) {
  return entry.metadata.readOnlyInEditor || editor.getRawOptions?.().readOnly;
}

function isBusy(session, entry, id) {
  return entry.metadata.saving || session.saves?.has(id) || session.diskReads?.has(id);
}

function captureTarget(session, documentId, editor, write) {
  const entry = session.entries.get(documentId);
  if (session.disposed || session.restoring || !entry) throw { code: 'missingDocument' };
  const model = editor?.getModel();
  if (!model || model.isDisposed?.() || model !== entry.buffer || (write && isReadOnly(editor, entry))) {
    throw { code: 'editorUnavailable' };
  }
  if (write && isBusy(session, entry, documentId)) throw { code: 'documentBusy' };
  return {
    entry, model, selections: selectionsOf(editor),
    version: model.getVersionId?.(), revision: entry.metadata.revision, changed: false,
  };
}

function targetIsCurrent(target, session, documentId, editor) {
  return !target.changed && !session.disposed && !session.restoring
    && (!target.focused || editor.hasTextFocus?.() === true)
    && session.entries.get(documentId) === target.entry && target.entry.buffer === target.model
    && editor.getModel() === target.model && !target.model.isDisposed?.()
    && target.model.getVersionId?.() === target.version && target.entry.metadata.revision === target.revision
    && sameSelections(target.selections, selectionsOf(editor));
}

function assertWritableTarget(target, session, documentId, editor) {
  if (!targetIsCurrent(target, session, documentId, editor) || isReadOnly(editor, target.entry)
    || isBusy(session, target.entry, documentId)) throw { code: 'clipboardTargetChanged' };
}

function finish(session, documentId, editor) {
  if (editor.hasTextFocus?.() !== true) editor.focus();
  session.startEditing(documentId);
}

function applyEdits(editor, id, edits) {
  editor.pushUndoStop();
  try {
    if (editor.executeEdits(`clipboard-${id}`, edits) === false) throw { code: 'editorUnavailable' };
  } finally { editor.pushUndoStop(); }
}

// Clipboard requests can take time. Keep the original ranges, and never apply a
// returned paste or cut to a different document, edited text or moved cursor.
export async function runClipboardCommand({ id, session, documentId, editor, isColumnSelectionMode = false }) {
  if (!['copy', 'cut', 'paste'].includes(id)) return false;
  const target = captureTarget(session, documentId, editor, id !== 'copy');
  const nonEmpty = target.selections.filter((range) => !isEmpty(range));
  if (id !== 'paste' && !nonEmpty.length) return true;
  if (!target.selections.length) throw { code: 'editorUnavailable' };
  // Toolbar and command-menu actions can start outside the editor. Establish
  // the explicit document target before waiting, then cancel if focus leaves.
  if (editor.hasTextFocus?.() !== true) editor.focus();
  target.focused = editor.hasTextFocus?.() === true;
  const context = { model: target.model, isColumnSelectionMode, isClipboardPaste: true };
  const changed = () => { target.changed = true; };
  const listeners = [
    editor.onDidChangeModel?.(changed), editor.onDidChangeCursorSelection?.(changed),
    target.focused ? editor.onDidBlurEditorText?.(changed) : null,
  ].filter(Boolean);
  try {
    if (id === 'paste') {
      const payload = await session.platform.readClipboardText();
      assertWritableTarget(target, session, documentId, editor);
      if (payload.text) {
        applyEdits(editor, id, buildPasteEdits(target.selections, payload.text, {
          ...context, columnBlockLineCount: payload.columnBlockLineCount,
        }));
      }
    } else {
      const payload = columnBlockClipboardPayload(target.selections, target.model, context)
        ?? { text: nonEmpty.map((range) => target.model.getValueInRange(range)).join('\n') };
      if (!payload.text) return true;
      await session.platform.writeClipboardText(payload);
      if (id === 'cut') {
        assertWritableTarget(target, session, documentId, editor);
        applyEdits(editor, id, nonEmpty.map((range) => ({ range, text: '', forceMoveMarkers: true })));
      } else if (!targetIsCurrent(target, session, documentId, editor)) return true;
    }
    finish(session, documentId, editor);
    return true;
  } finally { listeners.forEach((listener) => listener.dispose()); }
}
