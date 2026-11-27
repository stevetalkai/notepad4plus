import { isMultiKeywordMode } from '../search/multiKeywordSearch.js';

// main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WorkspaceDirectoryScanner / WorkspaceTargetFilter.
export const DEFAULT_EXCLUDED_DIRECTORIES = Object.freeze([
  '.git', '.svn', '.hg', 'node_modules', '.build', 'build', 'DerivedData',
  '__pycache__', '.idea', '.vscode', 'Pods', 'dist', '.next', '.nuxt',
]);
export const FOLDER_SEARCH_MODES = Object.freeze(['standard', 'multiKeywordLine', 'multiKeywordParagraph']);
// Foundation whitespacesAndNewlines contains Unicode White_Space plus U+200B;
// unlike JavaScript trim(), it retains U+FEFF. Native uses the same 26 scalars.
export const trimFolderSearchQuery = query => query.replace(/^[\p{White_Space}\u200B]+|[\p{White_Space}\u200B]+$/gu, '');
// main MultiKeywordSearch.keywords uses Character.isWhitespace (25 scalars),
// so an internal U+200B remains part of the keyword after the 26-scalar edge trim.
export const parseFolderSearchKeywords = query => query.split(/\p{White_Space}+/u).filter(Boolean);
export const parseExcludedDirectories = text => String(text).split(/[;；\n]/u).map(trimFolderSearchQuery).filter(Boolean);

// Only glob syntax is checked in the browser. Search regex syntax belongs to native ICU.
export function isFolderSearchGlobValid(value) {
  const chars = [...trimFolderSearchQuery(String(value))];
  let pattern = '^';
  for (let index = 0; index < chars.length; index++) {
    const char = chars[index];
    if (char === '*') {
      if (chars[index + 1] === '*') {
        index++;
        if (chars[index + 1] === '/') { index++; pattern += '(?:.*/)?'; }
        else pattern += '.*';
      } else pattern += '[^/]*';
    } else if (char === '?') pattern += '[^/]';
    else if (char === '[') {
      let content = '', closed = false;
      if (['!', '^'].includes(chars[index + 1])) { content = '^'; index++; }
      if (chars[index + 1] === ']') { content += '\\]'; index++; }
      while (++index < chars.length) {
        if (chars[index] === ']') { closed = true; break; }
        content += chars[index] === '\\' ? '\\\\' : chars[index];
      }
      if (!closed || !content || content === '^') return false;
      pattern += `[${content}]`;
    } else pattern += char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  try { new RegExp(`${pattern}$`, 'u'); return true; } catch { return false; }
}

export function folderSearchRequest(state, root, directoryId) {
  const notice = (localizationKey, params = {}) => ({ error: { localizationKey, params } });
  const query = trimFolderSearchQuery(state.query);
  if (!query) return notice('app.please_enter_search_text');
  if (!FOLDER_SEARCH_MODES.includes(state.mode)) return notice('app.unknown_search_error');
  if (isMultiKeywordMode(state.mode)) {

    const count = parseFolderSearchKeywords(query).length;
    if (count < 2) return notice('app.search_multi_keyword_too_few_placeholder', { count: 2 });
    if (count > 8) return notice('app.search_multi_keyword_too_many_placeholder', { count: 8 });
  }
  if (!isFolderSearchGlobValid(state.globPattern)) return notice('app.batch_glob_invalid_pattern');
  const multi = isMultiKeywordMode(state.mode);
  return { request: Object.freeze({ workspaceId: root.id, directoryId, query,
    matchCase: state.matchCase, wholeWord: !multi && state.wholeWord, isRegex: !multi && state.isRegex,
    mode: state.mode, selectedExtensions: Object.freeze([...state.selectedExtensions]),
    globPattern: trimFolderSearchQuery(state.globPattern), fileNameKeywords: state.fileNameKeywords,
    includeHiddenFiles: state.includeHiddenFiles,
    excludedDirectoryNames: Object.freeze(parseExcludedDirectories(state.excludedDirectoryNames)),
  }) };
}
