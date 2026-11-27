import { useEffect, useMemo, useRef, useState } from 'react';
import { Wand2, X } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { computeLineDiff } from '../textDiff/lineDiff.js';
import './aiDialogs.css';

// Fixed main AIResultSheet: result preview with a line diff (shown by
// default), Esc discards and Return applies. The whole result is applied.
export function AIResultDialog({ dialog, finish }) {
  const ref = useRef(null);
  const [showDiff, setShowDiff] = useState(true);
  const diff = useMemo(() => computeLineDiff(dialog.original, dialog.result,
    { contextLineCount: 1_000_000, maxVisibleRows: 2000 }), [dialog.original, dialog.result]);
  useEffect(() => { ref.current.showModal(); ref.current.querySelector('[data-default-focus]')?.focus(); }, []);
  return <dialog className="app-dialog ai-result-dialog" ref={ref} aria-labelledby="ai-result-title"
    onCancel={event => { event.preventDefault(); finish('discard'); }}>
    <div className="dialog-heading">
      <h2 id="ai-result-title"><Wand2 size={18} />{dialog.title}</h2>
      <label className="ai-result-toggle"><input type="checkbox" checked={showDiff} onChange={event => setShowDiff(event.target.checked)} />
        {t('app.show_diff')}</label>
      <button onClick={() => finish('discard')} aria-label={t('app.dismiss_dialog')}><X size={16} /></button>
    </div>
    <div className="ai-result-body" tabIndex={0}>
      {showDiff ? diff.rows.map(row => row.kind === 'omitted'
        ? <div key={row.id} className="ai-diff-line omitted">{t(row.omittedTextKey, { count: row.omittedLineCount })}</div>
        : <div key={row.id} className={`ai-diff-line ${row.kind}`}>
          <span className="ai-diff-marker">{row.kind === 'added' ? '+' : row.kind === 'removed' ? '-' : ' '}</span>{row.text}</div>)
        : <pre className="ai-result-text">{dialog.result}</pre>}
    </div>
    <div className="dialog-actions">
      <button onClick={() => finish('discard')}>{t('app.ai_discard')}</button>
      <button className="primary-button" data-default-focus onClick={() => finish('apply')}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); finish('apply'); } }}>{t('app.apply')}</button>
    </div>
  </dialog>;
}
