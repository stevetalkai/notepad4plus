import { monaco } from './runtime.js';

// Match main's editing accelerators while leaving file accelerators to Tauri.
export function installEditorShortcuts(editor, onAction) {
  const { KeyMod: mod, KeyCode: key } = monaco;
  const shortcuts = [
    ['duplicate-line', mod.CtrlCmd | key.KeyD], ['delete-line', mod.CtrlCmd | mod.Shift | key.KeyL],
    ['move-line-up', mod.CtrlCmd | mod.Shift | key.UpArrow], ['move-line-down', mod.CtrlCmd | mod.Shift | key.DownArrow],
    ['join-lines', mod.CtrlCmd | key.KeyJ], ['comment', mod.CtrlCmd | key.Slash],
    ['goto-line', mod.CtrlCmd | key.KeyL], ['goto-symbol', mod.CtrlCmd | mod.Shift | key.KeyO],
  ];
  const handles = shortcuts.map(([id, binding]) => editor.addAction({
    id: `notepad.${id}`, label: id, keybindings: [binding],
    precondition: 'editorTextFocus && !editorReadonly', run: () => onAction(id),
  }));
  return () => handles.forEach((handle) => handle.dispose());
}
