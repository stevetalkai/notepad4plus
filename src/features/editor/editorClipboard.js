import { monaco } from './runtime.js';
import { t } from '../../i18n/zh-Hans.js';

// All editor entry points use the native acknowledgement before cutting text.
// Find widgets and ordinary fields keep their browser clipboard events.
export function installEditorClipboard(editor, host, onAction) {
  const { KeyMod: mod, KeyCode: key } = monaco;
  const bindings = [
    ['cut', [mod.Shift | key.Delete, mod.CtrlCmd | key.KeyX]],
    ['copy', [mod.CtrlCmd | key.Insert, mod.CtrlCmd | key.KeyC]],
    ['paste', [mod.Shift | key.Insert, mod.CtrlCmd | key.KeyV]],
  ];
  const handles = bindings.map(([id, keybindings], index) => editor.addAction({
    id: `notepad.${id}`, label: t(`app.${id}`), keybindings,
    precondition: id === 'copy' ? 'editorTextFocus' : 'editorTextFocus && !editorReadonly',
    contextMenuGroupId: '9_cutcopypaste', contextMenuOrder: index + 1,
    run: () => onAction(id),
  }));
  const capture = (event) => {
    if (!editor.hasTextFocus()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    onAction(event.type);
  };
  for (const [id] of bindings) host.addEventListener(id, capture, true);
  return () => {
    handles.forEach((handle) => handle.dispose());
    for (const [id] of bindings) host.removeEventListener(id, capture, true);
  };
}
