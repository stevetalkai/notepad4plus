import { runTextFieldClipboardCommand } from '../editor/textFieldClipboard.js';

// Native menu and editor shortcuts must address the open form/report, rather
// than the document underneath it. The controller's own submit stays separate.
export async function handleMarkdownModalCommand({ id, editing, inspection, platform, root = document }) {
  const forms = editing?.controller.getSnapshot(), inspecting = inspection?.controller.getSnapshot().open;
  if (!forms?.linkDialog && !forms?.tableDialog && !inspecting) return false;
  if (id === 'close') {
    if (inspecting) inspection.controller.close();
    else editing.controller.closeDialog();
    return true;
  }
  const field = root.activeElement;
  if (!inspecting && field?.closest?.('[data-markdown-editing-dialog]')) {
    if (['cut', 'copy', 'paste'].includes(id)) await runTextFieldClipboardCommand({ id, platform, target: field });
    else if (id === 'select-all' && ['INPUT', 'TEXTAREA'].includes(field.tagName)) field.select();
  } else if (inspecting && id === 'copy') {
    const selection = root.getSelection?.(), dialog = root.querySelector?.('[data-markdown-inspection-dialog]');
    if (selection?.rangeCount && dialog?.contains(selection.anchorNode) && dialog.contains(selection.focusNode)) {
      const text = selection.toString();
      if (text) await platform.writeClipboardText({ text });
    }
  }
  return true;
}
