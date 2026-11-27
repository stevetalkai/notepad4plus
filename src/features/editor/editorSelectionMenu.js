// Source: main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0,
// Sources/UI/MonacoWebView.swift:610–616. Monaco 0.54 already owns the
// editor.action.selectAll command/accelerator; only its EditorContext entry is missing.
import { t, subscribeLocale } from '../../i18n/zh-Hans.js';

export function installEditorSelectionMenu(editor) {
  let active = true, action = null, registration = null;
  let unsubscribe = null, disposed = null;
  const refresh = () => {
    if (!active) return;
    action?.dispose();
    const current = registration = {};
    action = editor.addAction({
      id: 'notepad.select-all', label: t('app.select_all'),
      precondition: 'editorTextFocus', contextMenuGroupId: '9_select', contextMenuOrder: 1,
      run: () => {
        if (!active || registration !== current) return;
        const model = editor.getModel();
        if (!model || model.isDisposed()) return;
        let changed = false;
        const observer = editor.onDidChangeModel(() => { changed = true; });
        try {
          editor.focus();
          // Reject even a switch away and back inside synchronous focus handlers.
          if (changed || !active || registration !== current || editor.getModel() !== model || model.isDisposed()) return;
          editor.trigger('context-menu', 'editor.action.selectAll', null);
        } finally { observer.dispose(); }
      },
    });
  };
  const cleanup = () => {
    if (!active) return;
    active = false; registration = null;
    unsubscribe?.(); disposed?.dispose(); action?.dispose();
  };
  refresh();
  unsubscribe = subscribeLocale(refresh);
  disposed = editor.onDidDispose?.(cleanup);
  return cleanup;
}
