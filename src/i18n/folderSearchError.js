import { getLocale, matchLocale } from './localeStore.js';
import { LOCALE_RESOURCES } from './resources.js';
import { errorMessage, tForLocale } from './translate.js';

const sourceKeys = Object.freeze({
  workspaceSearchGlob: 'app.batch_glob_invalid_pattern',
  workspaceSearchCancelled: 'app.folder_search_cancelled',
  workspaceSearchBusy: 'app.workspace_searching',
  // Search's byte limit is decimal 1 MB, unlike the editor's 64 MiB limit.
  tooLarge: 'app.folder_search_size_limit',
  // The original resources have no message for an expired search session or
  // an internal Unicode conversion failure. Do not claim the file tree or the
  // document changed, and do not expose the backend's English status sentence.
  workspaceSearchUnavailable: 'app.unknown_search_error',
  workspaceSearchUnicode: 'app.unknown_search_error',
});

function queryError(locale, error) {
  const detail = typeof error?.detail === 'string' ? error.detail : '';
  // Only an explicitly named count is an input count. The native range text
  // "needs 2 to 8 keywords" contains bounds, not the user's number of keywords.
  const count = detail.match(/\b(?:multi[- ]keyword\s+count|keyword(?:s)?\s+count)\s*[:=]\s*(\d+)\b/i);
  if (count && Number(count[1]) < 2) {
    return tForLocale(locale, 'app.search_multi_keyword_too_few_placeholder', { count: 2 });
  }
  if (count && Number(count[1]) > 8) {
    return tForLocale(locale, 'app.search_multi_keyword_too_many_placeholder', { count: 8 });
  }
  if (/\bmulti[- ]keyword\b/i.test(detail) && /\b2\s*(?:to|[-–])\s*8\b/i.test(detail)) {
    return [
      tForLocale(locale, 'app.search_multi_keyword_too_few_placeholder', { count: 2 }),
      tForLocale(locale, 'app.search_multi_keyword_too_many_placeholder', { count: 8 }),
    ].join('\n');
  }
  return tForLocale(locale, 'app.please_enter_search_text');
}

function fallbackForLocale(locale, error) {
  if (locale === getLocale()) return errorMessage(error);
  // Match errorMessage's known-code/detail behavior for an explicit locale
  // without changing the application's language or notifying its subscribers.
  const key = `app.error.${error?.code}`;
  const known = Object.hasOwn(LOCALE_RESOURCES.en, key);
  const message = known ? tForLocale(locale, key) : tForLocale(locale, 'app.error.generic', {
    detail: error?.detail ?? error?.message ?? String(error),
  });
  return error?.detail && known ? `${message}\n${error.detail}` : message;
}

export function folderSearchErrorForLocale(locale, error) {
  const language = matchLocale(locale) ?? 'en';
  if (error?.code === 'workspaceSearchRegex') {
    return tForLocale(language, 'app.workspace_regex_invalid_placeholder', {
      detail: error?.detail || error?.message || tForLocale(language, 'app.unknown_search_error'),
    });
  }
  if (error?.code === 'workspaceSearchQuery') return queryError(language, error);
  const key = sourceKeys[error?.code];
  return key ? tForLocale(language, key) : fallbackForLocale(language, error);
}

export function folderSearchError(error) {
  return folderSearchErrorForLocale(getLocale(), error);
}
