import { useEffect, useMemo, useRef } from 'react';
import { buildSideBySideRows } from './sideBySideRows.js';
import { installSideBySideClipboard } from './sideBySideClipboard.js';
import './sideBySideDiff.css';

export function SideBySideDiff({ rows = [], pairedRows, t, clipboardPlatform, onClipboardError, headers = null }) {
  const host = useRef(null), latestError = useRef(onClipboardError);
  latestError.current = onClipboardError;
  const displayed = useMemo(() => pairedRows ?? buildSideBySideRows(rows), [pairedRows, rows]);
  const [left, right] = headers ?? [t('app.current_file'), t('app.result_view')];
  useEffect(() => installSideBySideClipboard(host.current, clipboardPlatform,
    error => latestError.current?.(error)), [clipboardPlatform]);
  return <section className="side-by-side-diff" data-side-by-side-diff ref={host} tabIndex={0}
    role="table" aria-label={`${left} / ${right}`}>
    <div className="side-by-side-diff-header" role="row">
      <div role="columnheader">{left}</div>
      <div role="columnheader">{right}</div>
    </div>
    <div className="side-by-side-diff-scroll" role="rowgroup">
      {displayed.map(row => row.kind === 'omitted'
        ? <div key={row.id} className="side-by-side-diff-omitted" role="row">
          <div role="cell" aria-colspan={2}>{t(row.omittedTextKey, { count: row.omittedLineCount })}</div>
        </div>
        : <div key={row.id} className="side-by-side-diff-row" role="row">
          <DiffCell row={row.oldRow} segments={row.oldSegments} side="old" />
          <DiffCell row={row.newRow} segments={row.newSegments} side="new" />
        </div>)}
    </div>
  </section>;
}

function DiffCell({ row, segments, side }) {
  const kind = row?.kind ?? 'empty';
  const marker = kind === 'added' ? '+' : kind === 'removed' ? '-' : kind === 'unchanged' ? ' ' : '';
  const lineNumber = side === 'old' ? row?.oldLineNumber : row?.newLineNumber;
  const parts = row ? segments ?? [{ text: row.text, isChanged: false }] : [];
  return <div className={`side-by-side-diff-cell is-${kind}`} role="cell" data-side={side}>
    <span className="side-by-side-diff-marker" aria-hidden="true">{marker}</span>
    <span className="side-by-side-diff-line-number" aria-hidden="true">{lineNumber ?? ''}</span>
    <span className="side-by-side-diff-text">{parts.map((part, index) =>
      <span key={index} className={part.isChanged ? 'is-changed' : undefined}>{part.text.replaceAll('\t', '    ')}</span>)}</span>
  </div>;
}
