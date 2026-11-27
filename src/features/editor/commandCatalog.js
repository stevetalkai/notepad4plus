import { t } from '../../i18n/zh-Hans.js';
import { isJSONFormattingModel } from '../jsonFormatting/JSONFormatting.js';

// IDs below were checked against this project's Monaco 0.54 contributions.
export const editorCommands = [
  { id: 'undo', action: 'undo', write: true },
  { id: 'redo', action: 'redo', write: true },
  { id: 'cut', write: true },
  { id: 'copy' },
  { id: 'paste', write: true },
  { id: 'duplicate-line', write: true, key: 'duplicate_line' },
  { id: 'delete-line', action: 'editor.action.deleteLines', write: true, key: 'delete_current_line' },
  { id: 'move-line-up', action: 'editor.action.moveLinesUpAction', write: true, key: 'move_line_up' },
  { id: 'move-line-down', action: 'editor.action.moveLinesDownAction', write: true, key: 'move_line_down' },
  { id: 'join-lines', action: 'editor.action.joinLines', write: true, key: 'join_lines' },
  { id: 'comment', action: 'editor.action.commentLine', write: true, key: 'toggle_line_comment' },
  { id: 'indent', action: 'editor.action.indentLines', write: true },
  { id: 'outdent', action: 'editor.action.outdentLines', write: true },
  { id: 'spaces-to-tabs', write: true, key: 'spaces_to_tabs' },
  { id: 'tabs-to-spaces', write: true, key: 'tabs_to_spaces' },
  { id: 'uppercase', action: 'editor.action.transformToUppercase', write: true },
  { id: 'lowercase', action: 'editor.action.transformToLowercase', write: true },
  { id: 'titlecase', action: 'editor.action.transformToTitlecase', write: true },
  { id: 'trim-trailing', action: 'editor.action.trimTrailingWhitespace', write: true, key: 'trim_trailing' },
  { id: 'format', action: 'editor.action.formatDocument', write: true },
  { id: 'fold-all', action: 'editor.foldAll', key: 'fold_all', folding: true },
  { id: 'unfold-all', action: 'editor.unfoldAll', key: 'unfold_all', folding: true },
  { id: 'find', action: 'actions.find' },
  { id: 'replace', action: 'editor.action.startFindReplaceAction' },
  { id: 'goto-line', action: 'editor.action.gotoLine', key: 'goto_line' },
  { id: 'goto-symbol', action: 'editor.action.quickOutline', key: 'goto_symbol' },
  { id: 'select-all', key: 'select_all' },
  { id: 'select-occurrences', action: 'editor.action.selectHighlights', key: 'select_occurrences' },
];

export function commandLabel(command) { return t(`app.${command.key ?? command.id}`); }

export function availableEditorCommands(editor) {
  if (!editor?.getModel() || editor.getModel().isDisposed()) return [];
  const large = editor.getModel().performanceLarge;
  return editorCommands.filter((command) => !(command.folding && large) &&
    (!command.action || ['undo', 'redo'].includes(command.action)
      || command.id === 'format' && isJSONFormattingModel(editor.getModel()) || editor.getAction(command.action)?.isSupported()));
}
