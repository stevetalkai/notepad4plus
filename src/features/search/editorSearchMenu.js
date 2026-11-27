// Source: main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0,
// Sources/UI/MonacoWebView.swift:610–623 (the shared search/replace panel).
import { t, subscribeLocale } from '../../i18n/zh-Hans.js';

export function installEditorSearchMenu(editor, onAction) {
  let active = true, action = null, registration = null;
  let unsubscribe = null, disposed = null;
  const refresh = () => {
    if (!active) return;
    action?.dispose();
    const current = registration = {};
    action = editor.addAction({
      id: 'notepad.search-replace', label: t('app.search_replace'),
      precondition: 'editorTextFocus',
      // Monaco 0.54 sorts groups lexically; this follows 9_cutcopypaste
      // and the native select-all group's 9_select, with its own separator.
      contextMenuGroupId: '9_select_search', contextMenuOrder: 1,
      run: () => {
        if (!active || registration !== current) return;
        const model = editor.getModel();
        if (!model || model.isDisposed()) return;
        return onAction('find');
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
