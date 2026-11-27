import { t } from '../i18n/zh-Hans.js';
import { badgedLabel, contributions } from '../extensions.js';
import { toolbarVisibilityStore } from '../features/toolbar/ToolbarVisibilityStore.js';

const labelKeys = {
  'editor-layout': 'editor_layout', 'layout-single': 'editor_layout_single', 'layout-columns': 'editor_layout_columns',
  'layout-rows': 'editor_layout_rows', 'layout-grid': 'editor_layout_grid', 'move-tab-next-group': 'move_tab_to_next_group',
  'toolbar-compact': 'toolbar.compact.enable',
  help: 'menu_help', 'keyboard-shortcuts': 'keyboard_shortcuts',
  file: 'menu_file', edit: 'menu_edit', view: 'menu_view', new: 'new_tab', open: 'open_file', recent: 'recent_files',
  'open-folder': 'open_folder', 'workspace-records': 'open_recent_workspace', 'import-mac-data': 'mac_import.menu_item',
  save: 'save', 'save-as': 'save_as',
  print: 'print', 'export-html': 'export_as_html', 'export-pdf': 'export_as_pdf', 'export-long-image': 'export_as_long_image', close: 'close_tab', reopen: 'reopen_closed', quit: 'quit',
  undo: 'undo', redo: 'redo', cut: 'cut', copy: 'copy', paste: 'paste', 'select-all': 'select_all', find: 'find', replace: 'replace',
  'quick-open': 'quick_open', commands: 'command_palette',
  'workspace-search': 'workspace_search',
  'duplicate-line': 'duplicate_line', 'delete-line': 'delete_current_line', 'move-line-up': 'move_line_up',
  'move-line-down': 'move_line_down', 'join-lines': 'join_lines', comment: 'toggle_line_comment',
  indent: 'indent', outdent: 'outdent', format: 'format', 'goto-line': 'goto_line', 'goto-symbol': 'goto_symbol',
  sidebar: 'folder_sidebar', preview: 'preview', minimap: 'minimap', theme: 'theme', 'word-wrap': 'word_wrap',
  'fold-all': 'fold_all', 'unfold-all': 'unfold_all', about: 'about', settings: 'settings',
  'font-increase': 'increase_font_size', 'font-decrease': 'decrease_font_size', 'font-reset': 'reset_font_size',
  'normal-mode': 'normal_mode', 'zen-mode': 'zen_mode', 'minimal-mode': 'minimal_mode',
  'file-info': 'file_information', 'reveal-document': 'reveal_in_file_manager', 'copy-document-path': 'copy_file_path',
  'workspace-locator': 'workspace_file_locator', 'reveal-workspace-document': 'locate_in_workspace',
  'toggle-bookmark': 'toggle_bookmark', 'next-bookmark': 'next_bookmark', 'previous-bookmark': 'previous_bookmark',
  'clear-bookmarks': 'clear_all_bookmarks', bookmarks: 'show_bookmarks',
  scripts: 'script', 'open-script': 'open_script_window',
  ai: 'ai', 'ai-writing-assistant': 'writing_assistant.title', 'ai-settings': 'ai_settings',
  'ai-op-translate': 'ai.translate', 'ai-op-summarize': 'ai.summarize', 'ai-op-fix-grammar': 'ai.fix_grammar',
  'ai-op-improve-writing': 'ai.improve_writing', 'ai-op-explain-code': 'ai.explain_code', 'ai-op-simplify': 'ai.simplify',
};

// Extensions add `menuLabels: { [native menu item id]: key or { key, badge } }` for the items
// they register natively.
export function nativeMenuLabels() {
  const labels = { ...labelKeys, 'toolbar-compact': toolbarVisibilityStore().getSnapshot().compact ? 'toolbar.compact.restore' : 'toolbar.compact.enable' };
  return Object.fromEntries(Object.entries(Object.assign(labels, ...contributions('menuLabels')))
    .map(([id, label]) => [id, typeof label === 'string' ? t(`app.${label}`) : badgedLabel(label, t(`app.${label.key}`))]));
}
