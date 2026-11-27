// Fixed main MonacoWebView context menu (593-610): with exactly one non-empty
// selection in a document that is neither Markdown (its own menu) nor SQL
// (the SQL assistant submenu), offer the quick operations except Explain Code.
import { t, subscribeLocale } from '../../i18n/zh-Hans.js';
import { AI_OPERATION_PREFIX } from './aiActions.js';
import { AI_TOOLBAR_OPERATIONS, aiOperationTitleKey } from './aiOperations.js';

const WHEN = 'editorTextFocus && editorHasSelection && !editorHasMultipleSelections'
  + " && editorLangId != 'markdown' && editorLangId != 'mdx' && editorLangId != 'sql'";

export function installEditorAIMenu(editor, onAction) {
  let active = true, actions = [], unsubscribe = null, disposed = null;
  const refresh = () => {
    if (!active) return;
    actions.forEach(action => action.dispose());
    actions = AI_TOOLBAR_OPERATIONS.map(({ id }, index) => editor.addAction({
      id: `notepad.ai.${id}`, label: `✦ ${t(aiOperationTitleKey(id))}`, precondition: WHEN,
      contextMenuGroupId: '8_ai', contextMenuOrder: index + 1,
      run: () => {
        const model = editor.getModel();
        if (!active || !model || model.isDisposed()) return;
        return onAction(`${AI_OPERATION_PREFIX}${id}`);
      },
    }));
  };
  const cleanup = () => {
    if (!active) return;
    active = false;
    unsubscribe?.(); disposed?.dispose(); actions.forEach(action => action.dispose());
  };
  refresh(); unsubscribe = subscribeLocale(refresh); disposed = editor.onDidDispose?.(cleanup);
  return cleanup;
}
