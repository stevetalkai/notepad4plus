import { t, subscribeLocale } from '../../i18n/zh-Hans.js';

export function installEditorScriptMenu(editor, onAction) {
  let active = true, action = null, registration = null;
  let unsubscribe = null, disposed = null;
  const refresh = () => {
    if (!active) return;
    action?.dispose();
    const current = registration = {};
    action = editor.addAction({
      id: 'notepad.script-selection', label: t('app.run_current_script_on_selected_text'),
      precondition: 'editorTextFocus', contextMenuGroupId: '9_select_script', contextMenuOrder: 1,
      run: () => {
        if (!active || current !== registration) return;
        const model = editor.getModel();
        if (!model || model.isDisposed()) return;
        return onAction('script-selection');
      },
    });
  };
  const cleanup = () => {
    if (!active) return;
    active = false; registration = null;
    unsubscribe?.(); disposed?.dispose(); action?.dispose();
  };
  refresh(); unsubscribe = subscribeLocale(refresh); disposed = editor.onDidDispose?.(cleanup);
  return cleanup;
}
