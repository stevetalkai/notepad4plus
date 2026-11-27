import { t } from '../../i18n/zh-Hans.js';

// Fixed main EditorViewModel.swift:3917–3949. Console logs have a separate copy action.
export function scriptReportText(report) {
  const result = report?.result;
  if (!result) return '';
  const mode = { analyze: 'app.analyze', transform: 'app.transform', hybrid: 'app.analyze_plus_transform' }[result.mode];
  const rows = [t('app.script_results_placeholder', { mode: t(mode ?? 'app.analyze') })];
  if (result.summary) {
    rows.push(result.summary.title);
    if (result.summary.detail) rows.push(result.summary.detail);
  }
  if (result.diagnostics.length) {
    rows.push('', t('app.diagnostics_placeholder', { count: result.diagnostics.length }));
    for (const diagnostic of result.diagnostics) {
      const location = t('app.line_placeholder_col_placeholder', {
        line: diagnostic.line, start: diagnostic.startColumn, end: diagnostic.endColumn,
      });
      rows.push(`${location}\t[${t(`app.${diagnostic.severity}`)}] ${diagnostic.message}${diagnostic.excerpt ? `\t${diagnostic.excerpt}` : ''}`);
    }
  }
  if (result.copyText) rows.push('', t('app.additional_text_2'), result.copyText);
  return rows.join('\n');
}
