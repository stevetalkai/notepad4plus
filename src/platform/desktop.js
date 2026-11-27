import { invoke, isTauri } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { xmlValidationCommands } from './xmlValidationCommands.js';
import { markdownPreviewCommands } from './markdownPreviewCommands.js';
import { markdownImageCommands } from './markdownImageCommands.js';
import { htmlPreviewCommands } from './htmlPreviewCommands.js';
import { exportCommands } from './exportCommands.js';
import { aiCommands } from './aiCommands.js';
import { migrationCommands } from './migrationCommands.js';

export const desktopAvailable = isTauri();

function native(command, args) {
  if (!desktopAvailable) return Promise.reject({ code: 'desktopRequired' });
  return invoke(command, args);
}

export const desktop = {
  pickSearchFolder: () => native('pick_search_folder'),
  beginDraft: () => native('begin_draft'),
  appendDraft: request => native('append_draft', request),
  finishDraft: request => native('finish_draft', request),
  readDraftRange: request => native('read_draft_range', request),
  readDocumentRange: request => native('read_document_range', request),
  beginStreamSave: request => native('begin_stream_save', { request }),
  appendStreamSave: request => native('append_stream_save', request),
  finishStreamSave: request => native('finish_stream_save', request),
  saveRendererCheckpoint: request => desktopAvailable ? native('save_renderer_checkpoint', { request }) : Promise.resolve(),
  takeRendererRecovery: () => desktopAvailable ? native('take_renderer_recovery') : Promise.resolve({ generation: 0, snapshot: null }),
  ...xmlValidationCommands(native),
  ...markdownPreviewCommands(native),
  ...markdownImageCommands(native),
  ...htmlPreviewCommands(native),
  ...exportCommands(native),
  ...aiCommands(native),
  ...migrationCommands(native),
  // Native drops carry only an id; paths stay in the main process.
  onFilesDropped: callback => desktopAvailable ? getCurrentWindow().listen('files-dropped', event => callback(event.payload))
    : Promise.resolve(() => {}),
  openScriptWindow: () => native('open_script_window'),
  closeScriptWindow: () => native('close_script_window'),
  readScriptWindowState: () => native('read_script_window_state'),
  publishScriptWindowState: frame => native('publish_script_window_state', { frame }),
  sendScriptWindowAction: request => native('send_script_window_action', { request }),
  finishScriptWindowAction: (id, response) => native('finish_script_window_action', { id, response }),
  onScriptWindowState: callback => getCurrentWindow().listen('script-window-state', event => callback(event.payload)),
  onScriptWindowAction: callback => getCurrentWindow().listen('script-window-action', event => callback(event.payload)),
  onScriptWindowClosed: callback => getCurrentWindow().listen('script-window-closed', event => callback(event.payload)),
  onScriptWindowMainQuit: callback => getCurrentWindow().listen('script-window-main-quit', callback),
  onScriptWindowFlush: callback => getCurrentWindow().listen('script-window-flush', event => callback(event.payload)),
  onScriptWindowClose: callback => getCurrentWindow().onCloseRequested(event => { event.preventDefault(); callback(); }),
  flushScriptWindow: id => emitTo('script', 'script-window-flush', { id }),
  requestMainQuit: () => native('send_script_window_action', { request: { name: 'quit', payload: { args: [] } } }),
  loadScriptLibrary: (request) => native('load_script_library', { request }),
  saveScriptLibrary: (request) => native('save_script_library', { request }),
  changeScriptPinning: (request) => native('change_script_pinning', { request }),
  setScriptMenu: (entries) => desktopAvailable ? native('set_script_menu', { entries }) : Promise.resolve(),
  pickScriptPackage: (request) => native('pick_script_package', { request }),
  exportScriptPackage: (request) => native('export_script_package', { request }),
  listScriptShareTargets: () => desktopAvailable ? native('list_script_share_targets') : Promise.resolve([]),
  shareScriptPackage: (request) => native('share_script_package', { request }),
  listExternalOpenFiles: () => desktopAvailable ? native('list_external_open_files') : Promise.resolve([]),
  readExternalScriptPackage: (id) => native('read_external_script_package', { id }),
  openExternalDocument: (id) => native('open_external_document', { id }),
  openExternalWorkspace: (id) => native('open_external_workspace', { id }),
  finishExternalFile: (id) => native('finish_external_file', { id }),
  onExternalOpenFiles: (callback) => desktopAvailable
    ? listen('external-open-files', () => callback()) : Promise.resolve(() => {}),
  getScriptDefaultLocale: () => native('get_script_default_locale'),
  startScript: (request) => native('start_script', { request }),
  readScriptResult: (runId) => native('read_script_result', { runId }),
  cancelScript: (runId) => native('cancel_script', { runId }),
  setMenuLabels: (labels) => desktopAvailable ? native('set_menu_labels', { labels }) : Promise.resolve(),
  readClipboardText: () => native('read_clipboard_text'),
  writeClipboardText: (request) => native('write_clipboard_text', { request }),
  openDocuments: () => native('open_documents'),
  pickWorkspace: () => native('pick_workspace'),
  closeWorkspace: (workspaceId) => native('close_workspace', { workspaceId }),
  releaseWorkspace: (workspaceId) => native('release_workspace', { workspaceId }),
  cancelWorkspaceRestore: () => desktopAvailable ? native('cancel_workspace_restore') : Promise.resolve(),
  listWorkspaceRecords: () => desktopAvailable ? native('list_workspace_records') : Promise.resolve({ recent: [], favorites: [], warning: null }),
  restoreWorkspace: () => desktopAvailable ? native('restore_workspace') : Promise.resolve({ root: null, warning: null }),
  openSavedWorkspace: (recordId) => native('open_saved_workspace', { recordId }),
  toggleWorkspaceFavorite: (workspaceId) => native('toggle_workspace_favorite', { workspaceId }),
  clearRecentWorkspaces: () => native('clear_recent_workspaces'),
  listWorkspaceDirectory: (request) => native('list_workspace_directory', {
    request: { ...request, locale: new Intl.Collator().resolvedOptions().locale },
  }),
  openWorkspaceFile: (request) => native('open_workspace_file', { request }),
  startWorkspaceSearch: (request) => native('start_workspace_search', {
    request: { ...request, locale: new Intl.Collator().resolvedOptions().locale },
  }),
  readWorkspaceSearchPage: (request) => native('read_workspace_search_page', { request }),
  cancelWorkspaceSearch: (request) => native('cancel_workspace_search', { request }),
  openWorkspaceSearchResult: (request) => native('open_workspace_search_result', { request }),
  startWorkspaceReplacePreview: (request) => native('start_workspace_replace_preview', {
    request: { ...request, search: { ...request.search, locale: new Intl.Collator().resolvedOptions().locale } },
  }),
  readWorkspaceReplacePreview: (request) => native('read_workspace_replace_preview', { request }),
  readWorkspaceBatchHistoryResults: request => native('read_workspace_batch_history_results', { request }),
  cancelWorkspaceReplacePreview: (request) => native('cancel_workspace_replace_preview', { request }),
  validateWorkspaceReplacePreview: (request) => native('validate_workspace_replace_preview', { request }),
  executeWorkspaceReplace: (request) => native('execute_workspace_replace', { request }),
  listWorkspaceReplaceHistory: (request) => native('list_workspace_replace_history', { request }),
  readWorkspaceReplaceHistoryFile: (request) => native('read_workspace_replace_history_file', { request }),
  clearWorkspaceReplaceHistory: (request) => native('clear_workspace_replace_history', { request }),
  onWorkspaceSearchProgress: (callback) => desktopAvailable
    ? listen('workspace-search-progress', ({ payload }) => callback(payload)) : Promise.resolve(() => {}),
  createWorkspaceFile: (request) => native('create_workspace_file', { request }),
  duplicateWorkspaceFile: (request) => native('duplicate_workspace_file', { request }),
  renameWorkspaceNode: (request) => native('rename_workspace_node', { request }),
  prepareWorkspaceTrash: (request) => native('prepare_workspace_trash', { request }),
  trashWorkspaceNode: (request) => native('trash_workspace_node', { request }),
  cancelWorkspaceTrash: (request) => native('cancel_workspace_trash', { request }),
  readWorkspaceNodeText: (request) => native('read_workspace_node_text', { request }),
  showWorkspaceNode: (request) => native('show_workspace_node', { request }),
  previewWorkspaceComparison: (request) => native('preview_workspace_comparison', { request }),
  readWorkspaceIndex: (request) => native('read_workspace_index', { request }),
  findWorkspaceFiles: (request) => native('find_workspace_files', { request }),
  openWorkspaceIndexFile: (request) => native('open_workspace_index_file', { request }),
  revealWorkspaceDocument: (request) => native('reveal_workspace_document', {
    request: { ...request, locale: new Intl.Collator().resolvedOptions().locale },
  }),
  onWorkspaceIndexChange: (callback) => desktopAvailable
    ? listen('workspace-index-changed', ({ payload }) => callback(payload)) : Promise.resolve(() => {}),
  readWorkspaceAnnotations: (workspaceId) => native('read_workspace_annotations', { request: { workspaceId } }),
  writeDocumentAnnotations: (request) => native('write_document_annotations', { request }),
  moveDocumentAnnotations: (request) => native('move_document_annotations', { request }),
  openWorkspaceAnnotation: (request) => native('open_workspace_annotation', { request }),
  clearWorkspaceBookmarks: (request) => native('clear_workspace_bookmarks', { request }),
  retryWorkspaceAnnotations: (request) => native('retry_workspace_annotations', { request }),
  saveDocument: (request) => native('save_document', { request }),
  autoSaveDocument: (request) => native('auto_save_document', { request }),
  redecodeDocument: (id, encoding) => native('redecode_document', { id, encoding }),
  reopenDocument: (id) => native('reopen_document', { id }),
  listRecentDocuments: () => desktopAvailable ? native('list_recent_documents') : Promise.resolve({ documents: [], warning: null }),
  openRecentDocument: (recentId) => native('open_recent_document', { recentId }),
  clearRecentDocuments: () => native('clear_recent_documents'),
  restoreOpenTabs: () => desktopAvailable ? native('restore_open_tabs') : Promise.resolve({ documents: [], activeId: null, warning: null }),
  saveOpenTabs: (request) => desktopAvailable ? native('save_open_tabs', { request }) : Promise.resolve(),
  inspectDiskDocuments: (documents) => native('inspect_disk_documents', { documents }),
  readDiskDocument: (id, encoding) => native('read_disk_document', { id, encoding }),
  readSavedDocument: (id, version, encoding) => native('read_saved_document', { id, version, encoding }),
  getFileInfo: (id) => native('get_file_info', { id }),
  revealDocument: (id) => native('reveal_document', { id }),
  acceptDiskDocument: (id, ticket) => native('accept_disk_document', { id, ticket }),
  listFileSnapshots: (id) => native('list_file_snapshots', { id }),
  readFileSnapshot: (id, snapshotId) => native('read_file_snapshot', { id, snapshotId }),
  deleteFileSnapshot: (id, snapshotId) => native('delete_file_snapshot', { id, snapshotId }),
  getSnapshotPreferences: () => native('get_snapshot_preferences'),
  setSnapshotRetention: (retention) => native('set_snapshot_retention', { retention }),
  // Browser preview never opens native files, but can close its own blank models.
  releaseDocument: (id, { remember = false } = {}) => desktopAvailable ? native('release_document', { id, remember }) : Promise.resolve(),
  setTitle: (title) => desktopAvailable ? getCurrentWindow().setTitle(title) : Promise.resolve(),
  onMenu: (callback) => desktopAvailable ? getCurrentWindow().listen('app-menu', ({ payload }) => callback(payload)) : Promise.resolve(() => {}),
  onClose: (callback) => desktopAvailable ? getCurrentWindow().onCloseRequested((event) => {
    event.preventDefault();
    callback();
  }) : Promise.resolve(() => {}),
  destroy: () => getCurrentWindow().destroy(),
};
