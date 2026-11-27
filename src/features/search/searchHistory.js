// main: EditorViewModel.searchHistory; persist the resolved query, ten exact entries.
export const SEARCH_HISTORY_KEY = 'notepad-rebuild-search-history-v1';
export function readSearchHistory(storage) {
  try {
    const values = JSON.parse(storage?.getItem(SEARCH_HISTORY_KEY) ?? '[]');
    if (!Array.isArray(values) || values.some(value => typeof value !== 'string')) return { history: [], warning: true };
    return { history: [...new Set(values.map(value => value.trim()).filter(Boolean))].slice(0, 10), warning: false };
  } catch { return { history: [], warning: true }; }
}
export function rememberSearch(history, query) {
  const term = query.trim();
  return term ? [term, ...history.filter(value => value !== term)].slice(0, 10) : history;
}
export function writeSearchHistory(storage, history) {
  try {
    if (!storage) return false;
    if (history.length) storage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(history));
    else storage.removeItem(SEARCH_HISTORY_KEY);
    return true;
  } catch { return false; }
}
