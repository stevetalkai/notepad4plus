import { FileSearch, X } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { SideBySideDiff } from '../textDiff/SideBySideDiff.jsx';

const translate = (key, params) => t(key === 'app.current_file' ? 'app.batch_history_backup_version'
  : key === 'app.result_view' ? 'app.current_file' : key, params);

export function BatchHistoryComparison({ comparison, actions }) {
  return <section className="batch-history-comparison">
    <header><FileSearch size={13} aria-hidden="true" /><div>
      <strong>{t('app.batch_history_compare_current')} · {comparison.name}</strong><code>{comparison.relativePath}</code></div>
      <span>{t('app.changed_lines_placeholder', { count: comparison.diff.summary.changedLineCount })}</span>
      <button type="button" onClick={actions.closeComparison} aria-label={t('app.dismiss_dialog')}><X size={13} /></button></header>
    <SideBySideDiff rows={comparison.diff.rows} pairedRows={comparison.diff.pairedRows} t={translate}
      clipboardPlatform={actions.platform} onClipboardError={actions.failComparison} />
  </section>;
}
