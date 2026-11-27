import { t } from '../../i18n/zh-Hans.js';

export function jsonExplorerLocalization() {
  return {
    title: t('app.json_structure'), searchTitle: t('app.json_search'), root: t('app.json_root'),
    resizeColumn: t('app.json_resize_column'), children: count => t('app.json_children', { count }),
    invalidTitle: t('app.json_invalid_title'), locateError: t('app.json_locate_error'),
    largeTitle: t('app.json_large_title'), largeBody: t('app.json_large_body'),
    copyKey: t('app.json_copy_key'), copyValue: t('app.json_copy_value'),
    copyJSONPath: t('app.json_copy_jsonpath'), copyJSONPointer: t('app.json_copy_pointer'), copied: t('app.json_copied'),
    relatedTitle: t('app.json_related_values'),
    searchPlaceholder: t('app.json_search_placeholder'), searchScopeAll: t('app.json_search_scope_all'),
    searchScopeKey: t('app.json_search_scope_key'), searchScopePath: t('app.json_search_scope_path'),
    searchScopeValue: t('app.json_search_scope_value'), noSearchResults: t('app.json_no_search_results'),
    resultCount: count => t('app.json_result_count', { count }),
    relatedSummary: params => t('app.json_related_summary', params), sampleCount: params => t('app.json_sample_count', params),
    copyRelatedValues: ({ count, limited }) => t(limited ? 'app.json_copy_related_values_limited' : 'app.json_copy_related_values', { count }),
    types: t('app.json_types'), path: t('app.json_path'),
    typeNames: Object.fromEntries(['object', 'array', 'string', 'number', 'boolean', 'null']
      .map(type => [type, t(`app.json_type_${type}`)])),
  };
}
