// New app keys map to main de52d696 resource names. Shared i18n owns the values.
export const SNIPPET_MESSAGE_SOURCES = Object.freeze({
  'app.snippets': 'app.snippets',
  'app.insert_snippet': 'app.insert_snippet',
  'app.manage_snippets': 'app.manage_snippets',
  'app.search_snippets': 'app.search_snippets',
  'app.no_snippets_title': 'app.no_snippets_title',
  'app.no_snippets_open_settings': 'app.no_snippets_open_settings',
  'app.no_results': 'app.no_results',
  'app.clear_search': 'app.clear_search',
  'app.save': 'app.save',
  ...Object.fromEntries(['new_name', 'untitled', 'empty', 'select_prompt', 'field_name', 'field_prefix',
    'field_content', 'name_placeholder', 'prefix_placeholder', 'delete']
    .map(name => [`app.snippets_${name}`, `settings.snippets.${name}`])),
});

export const SNIPPET_NEW_MESSAGES = Object.freeze({
  'app.snippets_storage_failed': '文本片段无法保存到本机；当前片段仍保留，重启后可能恢复为旧内容。',
});
