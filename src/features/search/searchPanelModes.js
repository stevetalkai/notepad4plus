// main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, EditorSearchModels.swift.
export const SEARCH_PANEL_MODES = Object.freeze([
  ['contains', 'app.search_mode_contains', 'contains'],
  ['startsWith', 'app.search_mode_starts_with', 'left'],
  ['endsWith', 'app.search_mode_ends_with', 'right'],
  ['wholeWord', 'app.search_mode_whole_word', 'word'],
  ['lineStartsWith', 'app.search_mode_line_starts_with', 'lineLeft'],
  ['lineEndsWith', 'app.search_mode_line_ends_with', 'lineRight'],
  ['wholeLine', 'app.search_mode_whole_line', 'line'],
  ['multiKeywordLine', 'app.search_mode_multi_keyword_line', 'multiLine'],
  ['multiKeywordParagraph', 'app.search_mode_multi_keyword_paragraph', 'paragraph'],
].map(([id, titleKey, icon]) => Object.freeze({ id, titleKey, icon })));
