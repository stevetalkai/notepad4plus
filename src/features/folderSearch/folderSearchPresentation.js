import { t } from '../../i18n/zh-Hans.js';
import { folderSearchError as nativeSearchError } from '../../i18n/folderSearchError.js';

export function folderSearchError(error) {
  if (!error) return '';
  return error.localizationKey ? t(error.localizationKey, error.params ?? {}) : nativeSearchError(error);
}

export function folderSearchStatus(state) {
  if (state.running) return 'app.workspace_searching';
  if (state.cancelled) return 'app.folder_search_cancelled';
  if (state.update?.finished === false) return 'app.folder_search_incomplete';
  if (state.update?.result.skippedFileCount > 0) return 'app.folder_search_finished_with_skips';
  return 'app.folder_search_finished';
}

export function folderSearchBytes(bytes) {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${(bytes / 1000).toFixed(2)} KB`;
  return `${(bytes / 1_000_000).toFixed(2)} MB`;
}

export function extensionGrid(extensions, width) {
  const columns = Math.max(1, Math.floor((width + 4) / 76));
  const visible = extensions.slice(0, columns * 2 - 1);
  return { columns, visible, hasMore: extensions.length > visible.length };
}

export const FOLDER_RESULT_ROW_HEIGHT = 26;
export function folderResultRows(groups) {
  const rows = [], headers = [];
  for (const group of groups) {
    headers.push(rows.length);
    rows.push({ kind: 'header', id: `header:${group.id}`, group });
    for (const match of group.matches) rows.push({ kind: 'match', id: match.id, group, match });
  }
  return { rows, headers };
}

export function folderResultWindow(rows, headers, scrollTop, height) {
  const first = Math.max(0, Math.floor(scrollTop / FOLDER_RESULT_ROW_HEIGHT) - 6);
  const end = Math.min(rows.length, Math.ceil((scrollTop + height) / FOLDER_RESULT_ROW_HEIGHT) + 6);
  let active = -1;
  // Page additions can insert a file header above the current viewport; derive it from native order.
  for (let index = 0; index < headers.length && headers[index] * FOLDER_RESULT_ROW_HEIGHT <= scrollTop; index++) active = index;
  const headerIndex = active < 0 ? null : headers[active];
  const nextTop = active < 0 || active + 1 === headers.length ? Infinity : headers[active + 1] * FOLDER_RESULT_ROW_HEIGHT;
  return { first, end, height: rows.length * FOLDER_RESULT_ROW_HEIGHT, headerIndex,
    headerTop: Math.min(scrollTop, nextTop - FOLDER_RESULT_ROW_HEIGHT) };
}
