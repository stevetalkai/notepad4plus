import { commandLabel, editorCommands } from '../editor/commandCatalog.js';
import { t } from '../../i18n/zh-Hans.js';
import { isJSONFormattingModel } from '../jsonFormatting/JSONFormatting.js';
import { isStructuredPreviewEntry } from '../structuredPreview/previewTarget.js';
import { buildAIPaletteCommands } from '../ai/aiPaletteCommands.js';

const keys = {
  'layout-single': ['editor_layout_single', 'view', 'layout single group'],
  'layout-columns': ['editor_layout_columns', 'view', 'layout columns groups'],
  'layout-rows': ['editor_layout_rows', 'view', 'layout rows groups'],
  'layout-grid': ['editor_layout_grid', 'view', 'layout grid four groups'],
  'move-tab-next-group': ['move_tab_to_next_group', 'view', 'move tab next group'],
  'toolbar-compact': ['toolbar.compact.enable', 'view', 'toolbar compact restore buttons'],
  new: ['new_tab', 'file', 'new tab empty document'], open: ['open_file', 'file', 'open file'],
  'open-folder': ['open_folder', 'file', 'folder workspace directory open'],
  'close-workspace': ['close_workspace', 'file', 'workspace directory close'],
  'refresh-workspace': ['refresh_file_tree', 'file', 'workspace tree folder refresh reload'],
  'workspace-locator': ['workspace_file_locator', 'file', 'workspace file locate name path search'],
  'workspace-search': ['workspace_search', 'file', 'workspace folder content text search find'],
  'reveal-workspace-document': ['locate_in_workspace', 'file', 'workspace tree reveal current document location'],
  'reveal-document': ['reveal_in_file_manager', 'file', 'reveal show file manager explorer folder location'],
  'copy-document-path': ['copy_file_path', 'file', 'copy file path clipboard location'],
  'quick-open': ['quickaction.quick_open', 'file', 'open file search quick switch tabs recent'],
  'navigate-back': ['nav_previous_file', 'file', 'back previous file visit navigation'],
  'navigate-forward': ['nav_next_file', 'file', 'forward next file visit navigation'],
  'workspace-records': ['open_recent_workspace', 'file', 'workspace folder recent favorite'],
  'toggle-workspace-favorite': ['favorite_workspace', 'file', 'workspace folder favorite star'],
  'clear-recent-workspaces': ['clear_recent_workspaces', 'file', 'workspace folder recent clear'],
  'import-mac-data': ['mac_import.menu_item', 'file', 'import macos mac migrate settings scripts snippets'],
  save: ['save', 'file', 'save write disk'], 'save-as': ['save_as', 'file', 'save as export'],
  close: ['close_tab', 'file', 'close tab'], pin: ['toggle_pin', 'file', 'pin tab lock'],
  'workspace-create-file': ['quickaction.new_file_in_workspace', 'file', 'workspace directory new file create untitled'],
  recent: ['recent_files', 'file', 'recent open history'], reopen: ['reopen_closed', 'file', 'reopen closed tab'],
  history: ['file_history', 'file', 'history snapshots backup'], 'file-info': ['file_information', 'file', 'file information checksum md5 sha256'],
  'compare-disk': ['compare_disk', 'view', 'diff compare disk'], 'reload-disk': ['reload_disk', 'file', 'reload disk'],
  'compare-saved': ['compare_with_saved', 'view', 'diff compare changes saved'],
  'compare-clipboard': ['compare_with_clipboard', 'view', 'diff compare clipboard'],
  preview: ['preview', 'view', 'json jsonc json5 yaml yml preview structure'],
  'split-open': ['split_open', 'view', 'split secondary open'], 'split-close': ['split_close', 'view', 'split secondary close'],
  'split-swap': ['split_swap', 'view', 'split swap'], 'compare-secondary': ['split_compare', 'view', 'diff compare secondary'],
  'normal-mode': ['normal_mode', 'view', 'normal focus'], 'zen-mode': ['zen_mode', 'view', 'zen focus distraction fullscreen'],
  'minimal-mode': ['minimal_mode', 'view', 'minimal plain note focus background font'],
  'toggle-bookmark': ['toggle_bookmark', 'bookmarks', 'bookmark mark line'],
  'next-bookmark': ['next_bookmark', 'bookmarks', 'bookmark next navigate'],
  'previous-bookmark': ['previous_bookmark', 'bookmarks', 'bookmark previous navigate'],
  'clear-bookmarks': ['clear_all_bookmarks', 'bookmarks', 'bookmark clear remove'],
  bookmarks: ['show_bookmarks', 'bookmarks', 'bookmark list show'],
  sidebar: ['folder_sidebar', 'view', 'sidebar folder view'], minimap: ['minimap', 'view', 'minimap overview'],
  'snippets-settings': ['manage_snippets', 'settings', 'snippet text template manage'],
  'keyboard-shortcuts': ['keyboard_shortcuts', 'settings', 'keyboard shortcuts help keys'],
  settings: ['settings', 'settings', 'settings preferences config theme'], about: ['about', 'settings', 'about version'],
};
const details = { new: 'new_tab', save: 'save_file', close: 'close_current_tab', pin: 'pin_unpin_tab',
  'compare-saved': 'compare_unsaved_changes', 'compare-clipboard': 'compare_with_clipboard',
  'zen-mode': 'zen_mode', 'minimal-mode': 'minimal_mode', 'toggle-bookmark': 'toggle_bookmark',
  'next-bookmark': 'next_bookmark', 'previous-bookmark': 'previous_bookmark', 'clear-bookmarks': 'clear_all_bookmarks',
  settings: 'open_settings', 'goto-line': 'go_to_line', 'goto-symbol': 'go_to_symbol' };
const globalIds = new Set(['new', 'open', 'recent', 'sidebar', 'keyboard-shortcuts', 'settings', 'about', 'snippets-settings',
  'layout-single', 'layout-columns', 'layout-rows', 'layout-grid',
  'toolbar-compact',
  'normal-mode', 'zen-mode', 'minimal-mode', 'open-folder', 'close-workspace', 'refresh-workspace',
  'workspace-records', 'toggle-workspace-favorite', 'clear-recent-workspaces', 'workspace-locator',
  'workspace-create-file', 'import-mac-data',
  'workspace-search',
  'quick-open', 'navigate-back', 'navigate-forward']);
const savedIds = new Set(['history', 'compare-disk', 'reload-disk']);
const secondaryIds = new Set(['split-close', 'split-swap', 'compare-secondary']);
const primaryIds = new Set(['close', 'pin', 'history', 'file-info', 'compare-disk', 'reload-disk',
  'compare-saved', 'compare-clipboard', 'split-open', 'reveal-workspace-document', 'reveal-document', 'copy-document-path', 'preview']);

export function buildPaletteCommands({ session, split, target, comparison, shortcut, workspace }) {
  const primary = session.entries.get(session.activeId);
  const focused = session.entries.get(target.documentId);
  const ready = !!target.model && !target.model.isDisposed() && target.editor?.getModel() === target.model;
  const shortcutKeys = { new: 'N', open: 'O', save: 'S', 'save-as': '⇧S', close: 'W', reopen: '⇧T', 'zen-mode': '⇧K', 'quick-open': 'P', 'workspace-search': '⇧F', 'keyboard-shortcuts': '⇧/' };
  const commands = Object.entries(keys).map(([id, [key, group, words]]) => {
    const entry = primaryIds.has(id) ? primary : focused;
    let reason = '';
    if (['quick-open', 'navigate-back', 'navigate-forward', 'workspace-search'].includes(id) && (session.restoring || session.disposed)) reason = t('app.restoring_tabs');
    else if (id === 'navigate-back' && !session.getSnapshot().canNavigateBack) reason = t('app.palette_no_previous_file');
    else if (id === 'navigate-forward' && !session.getSnapshot().canNavigateForward) reason = t('app.palette_no_next_file');
    else if (['close-workspace', 'refresh-workspace', 'toggle-workspace-favorite', 'workspace-locator', 'reveal-workspace-document', 'workspace-create-file'].includes(id) && !workspace?.getSnapshot().root) reason = t('app.palette_workspace_required');
    else if (['open-folder', 'close-workspace', 'refresh-workspace', 'workspace-locator', 'workspace-search', 'reveal-workspace-document', 'workspace-create-file'].includes(id)
      && (workspace?.getSnapshot().picking || workspace?.getSnapshot().openingSaved || workspace?.getSnapshot().closing)) reason = t('app.workspace_loading');
    else if (id === 'clear-recent-workspaces' && !workspace?.getSnapshot().records?.recent.length) reason = t('app.no_recent_workspaces');
    else if (['toggle-workspace-favorite', 'clear-recent-workspaces'].includes(id) && workspace?.getSnapshot().recordsBusy) reason = t('app.workspace_loading');
    else if (id === 'reopen') { if (!session.getSnapshot().canReopen) reason = t('app.palette_no_closed_tabs'); }
    else if (!globalIds.has(id)) {
      if (!entry) reason = t('app.palette_document_required');
      else if (entry.metadata.saving || session.saves?.has(entry.metadata.id) || session.diskReads?.has(entry.metadata.id)) reason = t('app.error.documentBusy');
      else if (savedIds.has(id) && !entry.metadata.path) reason = t('app.error.fileRequired');
      else if (['reveal-workspace-document', 'reveal-document', 'copy-document-path'].includes(id) && !entry.metadata.path) reason = t('app.current_tab_is_not_saved_yet_cannot_reveal_location');
      else if (secondaryIds.has(id) && !split.secondaryId) reason = t('app.palette_secondary_required');
      else if (id === 'close' && entry.metadata.pinned) reason = t('app.error.pinnedTab');
      else if (id === 'compare-saved' && !entry.metadata.dirty) reason = t('app.palette_no_unsaved_changes');
      else if (id === 'preview' && split.layout && split.layout !== 'single') reason = t('app.preview_unavailable_in_editor_groups');
      else if (id === 'preview' && comparison) reason = t('app.palette_close_comparison');
      else if (id === 'preview' && !isStructuredPreviewEntry(entry)) reason = t('app.preview_unsupported_hint');
      else if (['bookmarks', 'toggle-bookmark', 'next-bookmark', 'previous-bookmark', 'clear-bookmarks', 'minimap'].includes(id)
        && (comparison || !ready)) reason = t(comparison ? 'app.palette_close_comparison' : 'app.palette_editor_required');
    }
    const subtitle = id === 'workspace-create-file' ? t('app.quickaction.new_file_in_workspace_subtitle')
      : id === 'quick-open' ? t('app.quick_open_shortcut_subtitle', { shortcut: `${shortcut}P` })
      : id === 'keyboard-shortcuts' ? t('app.quickaction.keyboard_shortcuts_subtitle')
      : details[id] ? t(`app.palette_detail_${details[id]}`) : '';
    const favorite = id === 'toggle-workspace-favorite' && workspace?.getSnapshot().records?.favorites.some(record =>
      workspace.getSnapshot().root?.recordId ? record.id === workspace.getSnapshot().root.recordId : record.path === workspace.getSnapshot().root?.path);
    return { id, label: t(`app.${favorite ? 'unfavorite_workspace' : key}`), group, keywords: words.split(' '), available: !reason,
      unavailableReason: reason, subtitle: id === 'zen-mode' && shortcut !== '⌘'
        ? subtitle.replace(/Cmd\+Shift\+K/g, 'Ctrl+Shift+K') : subtitle,
      shortcut: shortcutKeys[id] ? `${shortcut}${shortcutKeys[id]}` : undefined };
  });
  const editorRows = editorCommands.map(command => {
    let reason = '';
    if (!focused) reason = t('app.palette_document_required');
    else if (comparison) reason = t('app.palette_close_comparison');
    else if (!ready) reason = t('app.palette_editor_required');
    else if (focused.metadata.saving || session.saves?.has(focused.metadata.id) || session.diskReads?.has(focused.metadata.id)) reason = t('app.error.documentBusy');
    else if (command.write && focused.metadata.readOnlyInEditor) reason = t('app.palette_readonly_document');
    else if (command.folding && target.model.performanceLarge) reason = t('app.error.largeFileFolding');
    else if (command.action && !['undo', 'redo'].includes(command.action)
      && !(command.id === 'format' && isJSONFormattingModel(target.model))
      && !target.editor?.getAction(command.action)?.isSupported()) reason = t('app.error.editorActionUnavailable');
    return { id: command.id, label: commandLabel(command), group: 'navigation',
      keywords: command.id.split('-'), available: !reason, unavailableReason: reason,
      subtitle: details[command.id] ? t(`app.palette_detail_${details[command.id]}`) : '' };
  });
  return [...editorRows, ...['file', 'view', 'bookmarks', 'settings'].flatMap(group => commands.filter(command => command.group === group)),
    ...buildAIPaletteCommands(session, t, target.documentId)];
}
