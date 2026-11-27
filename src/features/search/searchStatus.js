export const searchNotice = (localizationKey, params = {}) => ({ localizationKey, params });
export function invalidSearchNotice(result) {
  if (result.reason === 'emptyQuery') return searchNotice('app.please_enter_search_text');
  if (result.reason === 'tooFewKeywords') return searchNotice('app.search_multi_keyword_too_few_placeholder', { count: result.minimum });
  if (result.reason === 'tooManyKeywords') return searchNotice('app.search_multi_keyword_too_many_placeholder', { count: result.maximum });
  return searchNotice('app.unknown_search_error');
}
export function searchSummaryNotice(summary) {
  if (summary.outcome === 'tooManyMatches') return searchNotice('app.streamed_search.replace_all_too_many_placeholder', { limit: summary.matchLimit });
  if (summary.isStreamed && summary.totalIsKnown === false && !summary.replacedCount) {
    return searchNotice('app.search_result_placeholder', { current: summary.currentMatch || '—', total: '—' });
  }
  return summary.replacedCount > 0
    ? searchNotice('app.replacement_complete_placeholder_replaced', { count: summary.replacedCount })
    : searchNotice('app.search_result_placeholder', { current: summary.currentMatch, total: summary.totalMatches });
}
export function searchMatchesNotice(results) {
  if (!results.totalMatches) return searchNotice('app.no_matches_in_current_file');
  return results.isTruncated
    ? searchNotice('app.placeholder_matches_in_current_file_showing_first_placeholder', { count: results.totalMatches, shown: results.matches.length })
    : searchNotice('app.placeholder_matches_in_current_file', { count: results.totalMatches });
}
