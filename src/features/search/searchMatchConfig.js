// Migrated from main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/searchEngine.js.
import { MULTI_KEYWORD_MIN_TOKENS, MULTI_KEYWORD_MAX_TOKENS, parseMultiKeywordTokens, normalizeSearchMode, isMultiKeywordMode } from "./multiKeywordSearch.js";

function escapeRegExp(source) {
  return source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Sources/Core/Search/EditorSearchModels.swift and EditorViewModel.buildSearchQuery.
export const SEARCH_MATCH_MODES = Object.freeze([
  'contains', 'startsWith', 'endsWith', 'wholeWord', 'lineStartsWith',
  'lineEndsWith', 'wholeLine', 'multiKeywordLine', 'multiKeywordParagraph',
]);

export function resolveSearchRequest({ query = '', replaceText = '', isRegex = false,
  matchCase = false, matchMode = 'contains' } = {}) {
  query = String(query);
  replaceText = String(replaceText);
  if (!SEARCH_MATCH_MODES.includes(matchMode)) return { valid: false, reason: 'invalidMode' };
  if (!query) return { valid: false, reason: 'emptyQuery' };
  if (isRegex) {
    return { valid: true, request: { query, replaceText, isRegex: true,
      matchCase: Boolean(matchCase), wholeWord: false, mode: 'standard', usesRegexReplacement: true } };
  }
  if (isMultiKeywordMode(matchMode)) {
    const count = parseMultiKeywordTokens(query).length;
    if (count < MULTI_KEYWORD_MIN_TOKENS) {
      return { valid: false, reason: 'tooFewKeywords', count, minimum: MULTI_KEYWORD_MIN_TOKENS };
    }
    if (count > MULTI_KEYWORD_MAX_TOKENS) {
      return { valid: false, reason: 'tooManyKeywords', count, maximum: MULTI_KEYWORD_MAX_TOKENS };
    }
    return { valid: true, request: { query, replaceText, isRegex: false,
      matchCase: Boolean(matchCase), wholeWord: false, mode: matchMode, usesRegexReplacement: false } };
  }
  const escaped = escapeRegExp(query);
  const patterns = {
    contains: query, startsWith: `${escaped}\\w*`, endsWith: `\\w*${escaped}`,
    wholeWord: `\\b${escaped}\\b`, lineStartsWith: `^\\s*${escaped}`,
    lineEndsWith: `${escaped}\\s*$`, wholeLine: `^\\s*${escaped}\\s*$`,
  };
  return { valid: true, request: { query: patterns[matchMode], replaceText,
    isRegex: matchMode !== 'contains', matchCase: Boolean(matchCase), wholeWord: false,
    mode: 'standard', usesRegexReplacement: false } };
}

export function buildSearchConfig(request = {}) {
  const query = String(request.query ?? "");
  const replaceText = String(request.replaceText ?? "");
  const isRegex = Boolean(request.isRegex);
  const matchCase = Boolean(request.matchCase);
  const wholeWord = Boolean(request.wholeWord);
  const mode = normalizeSearchMode(request.mode);
  const usesRegexReplacement = request.usesRegexReplacement !== false;

  if (!query) {
    return null;
  }

  if (isMultiKeywordMode(mode)) {
    const tokens = parseMultiKeywordTokens(query);
    if (
      tokens.length < MULTI_KEYWORD_MIN_TOKENS ||
      tokens.length > MULTI_KEYWORD_MAX_TOKENS
    ) {
      return null;
    }
    return {
      query,
      replaceText,
      isRegex: false,
      matchCase,
      wholeWord: false,
      mode,
      tokens,
      usesRegexReplacement: false
    };
  }

  if (!wholeWord) {
    return { query, replaceText, isRegex, matchCase, mode, usesRegexReplacement };
  }

  if (isRegex) {
    return {
      query: `\\b(?:${query})\\b`,
      replaceText,
      isRegex: true,
      matchCase,
      mode,
      usesRegexReplacement
    };
  }

  return {
    query: `\\b${escapeRegExp(query)}\\b`,
    replaceText,
    isRegex: true,
    matchCase,
    mode,
    usesRegexReplacement: false
  };
}

export function buildMultiKeywordHighlightConfig(request = {}) {
  const mode = normalizeSearchMode(request.highlightMode);
  if (!isMultiKeywordMode(mode)) {
    return null;
  }

  const tokens = parseMultiKeywordTokens(request.highlightQuery);
  if (
    tokens.length < MULTI_KEYWORD_MIN_TOKENS ||
    tokens.length > MULTI_KEYWORD_MAX_TOKENS
  ) {
    return null;
  }

  return {
    mode,
    tokens,
    matchCase: Boolean(request.highlightMatchCase)
  };
}
