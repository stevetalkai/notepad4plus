import { columnBlockClipboardPayload } from './columnBlockPaste.js';

const coordinates = ['startLineNumber', 'startColumn', 'endLineNumber', 'endColumn'];

// Comparison models are independent of document sessions. Copy their selected
// text without changing any model, undo history, focus or session metadata.
export async function copyPreviewSelection(editor, platform) {
  const model = editor?.getModel();
  if (!model || model.isDisposed?.()) throw { code: 'editorUnavailable' };
  const version = model.getVersionId?.();
  const selections = (editor.getSelections?.() ?? [editor.getSelection?.()].filter(Boolean))
    .map((range) => Object.fromEntries(coordinates.map((key) => [key, range[key]])));
  const nonEmpty = selections.filter((range) => range.startLineNumber !== range.endLineNumber
    || range.startColumn !== range.endColumn);
  if (!nonEmpty.length) return true;
  const payload = columnBlockClipboardPayload(selections, model, {
    isColumnSelectionMode: editor.isColumnSelectionMode?.() ?? false,
  }) ?? { text: nonEmpty.map((range) => model.getValueInRange(range)).join('\n') };
  if (!payload.text) return true;
  if (model.isDisposed?.() || editor.getModel() !== model || model.getVersionId?.() !== version) {
    throw { code: 'clipboardTargetChanged' };
  }
  await platform.writeClipboardText(payload);
  return true;
}
