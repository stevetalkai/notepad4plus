import { t } from '../../i18n/zh-Hans.js';
import { folderReplaceError as nativeReplaceError } from '../../i18n/folderReplaceError.js';

export function folderReplaceError(error) {
  if (!error) return '';
  if (error.code === 'workspaceSearchCancelled') return t('app.workspace_replace_canceled');
  return error.localizationKey ? t(error.localizationKey, error.params ?? {}) : nativeReplaceError(error);
}

export function folderReplaceStatus(state) {
  if (state.starting || state.running) return t('app.workspace_replace_scanning');
  if (state.cancelled) return t('app.workspace_replace_canceled');
  if (!state.validation || !state.update?.finished || state.error || state.update.error) return '';
  return state.update.totalMatches ? t('app.workspace_replace_preview_ready_placeholder', {
    matches: state.update.totalMatches, files: state.update.fileCount,
  }) : t('app.workspace_replace_no_matches');
}

export function canConfirmFolderReplace(state) {
  return !!state.validation && !!state.update?.finished && !state.update.cancelled && !state.update.error
    && !state.error && !state.starting && !state.running && !state.executing && !state.temporarilyHidden;
}

export function folderReplaceExecutionStatus(state) {
  if (state.executing) {
    if (state.cancelRequested) return t('app.workspace_replace_cancel_requested');
    return t({ preparing: 'app.workspace_replace_preparing', validating: 'app.workspace_replace_validating',
      writing: 'app.workspace_replace_replacing', refreshing: 'app.workspace_replace_refreshing' }[state.executionPhase]);
  }
  const result = state.executionResult;
  if (!result) return '';
  return t(result.cancelled ? 'app.workspace_replace_result_cancelled' : 'app.workspace_replace_result_summary', {
    written: result.writtenFiles.length, planned: result.plannedFiles, matches: result.writtenMatches,
  });
}

export const PREVIEW_FILE_HEIGHT = 42;
export function replacePreviewWindow(count, scrollTop, height = 360) {
  return { first: Math.max(0, Math.floor(scrollTop / PREVIEW_FILE_HEIGHT) - 4),
    end: Math.min(count, Math.ceil((scrollTop + height) / PREVIEW_FILE_HEIGHT) + 4),
    height: count * PREVIEW_FILE_HEIGHT };
}

export function isReplacePreviewCloseKey(event, platform = globalThis.navigator?.platform ?? '') {
  if (event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229 || event.altKey) return false;
  const mac = /Mac/.test(platform);
  return event.key === 'Escape' && !event.ctrlKey && !event.metaKey && !event.shiftKey
    || event.key?.toLowerCase() === 'w' && !event.shiftKey
      && (mac ? !!event.metaKey && !event.ctrlKey : !!event.ctrlKey && !event.metaKey);
}
