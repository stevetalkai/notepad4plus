import { useState } from 'react';
import { t } from '../../i18n/zh-Hans.js';
import { markdownEditingError } from './markdownActionPresentation.js';
import { useMarkdownFormDialog, markdownDialogBackdrop, markdownFormComposition } from './markdownFormDialog.js';
import { TABLE_ALIGNMENTS, validTableNumber, tableNumber, tableCellsForSize, tableAlignmentsForSize } from './markdownTableForm.js';
import './markdownEditingForms.css';

export function MarkdownTableDialog({ dialog, error, onCancel, onSubmit }) {
  const ref = useMarkdownFormDialog(), [rows, setRows] = useState(String(dialog.rows)), [columns, setColumns] = useState(String(dialog.columns));
  const [cells, setCells] = useState(() => tableCellsForSize(dialog.cells, dialog.rows + 1, dialog.columns));
  const [alignments, setAlignments] = useState(() => tableAlignmentsForSize(dialog.alignments, dialog.columns));
  const rowCount = tableNumber(rows, 20, dialog.rows), columnCount = tableNumber(columns, 10, dialog.columns);
  const grid = tableCellsForSize(cells, rowCount + 1, columnCount), alignment = tableAlignmentsForSize(alignments, columnCount);
  const canSubmit = validTableNumber(rows) && validTableNumber(columns);
  const changeCell = (rowIndex, columnIndex, value) => setCells(current => {
    const next = tableCellsForSize(current, rowCount + 1, columnCount); next[rowIndex][columnIndex] = value; return next;
  });
  const changeAlignment = (columnIndex, value) => setAlignments(current => {
    const next = tableAlignmentsForSize(current, columnCount); next[columnIndex] = value; return next;
  });
  return <dialog ref={ref} className="app-dialog markdown-editing-dialog markdown-table-dialog" data-markdown-editing-dialog
    aria-labelledby="markdown-table-title" onMouseDown={event => markdownDialogBackdrop(event, onCancel)}
    onCancel={event => { event.preventDefault(); onCancel(); }}>
    <form onKeyDown={markdownFormComposition} onSubmit={event => { event.preventDefault(); if (canSubmit) onSubmit({ rows: rowCount, columns: columnCount, cells: grid, alignments: alignment }); }}>
      <h2 id="markdown-table-title">{t('app.markdown_table')}</h2>
      <div className="markdown-table-controls">
        <label className="markdown-editing-field"><span>{t('app.markdown_data_rows')}</span><input data-default-focus type="number" min="1" max="20" value={rows} onChange={event => setRows(event.target.value)} /></label>
        <label className="markdown-editing-field"><span>{t('app.markdown_columns')}</span><input type="number" min="1" max="10" value={columns} onChange={event => setColumns(event.target.value)} /></label>
      </div>
      <div className="markdown-table-grid-scroll"><table className="markdown-table-grid"><thead>
        <tr className="markdown-table-alignments">{alignment.map((value, index) => <th key={index}>
          <div className="markdown-table-alignment-control" aria-label={`${t('app.markdown_alignment')} ${index + 1}`}>
            {TABLE_ALIGNMENTS.map(id => <button type="button" key={id} className={id === value ? 'is-active' : ''}
              aria-label={`${t(`app.markdown_align_${id}`)} ${index + 1}`} title={t(`app.markdown_align_${id}`)}
              aria-pressed={id === value} onClick={() => changeAlignment(index, id)}>
              <span className={`markdown-table-alignment-icon is-${id}`} aria-hidden="true"><span /><span /><span /></span>
            </button>)}
          </div>
        </th>)}</tr>
        <tr>{grid[0].map((cell, index) => <th key={index}><input value={cell} placeholder={`${t('app.markdown_header')} ${index + 1}`}
          aria-label={`${t('app.markdown_header')} ${index + 1}`} onChange={event => changeCell(0, index, event.target.value)} /></th>)}</tr>
      </thead><tbody>{grid.slice(1).map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, index) => <td key={index}>
        <input value={cell} placeholder={t('app.markdown_cell')} aria-label={`${t('app.markdown_cell')} ${rowIndex + 1}, ${index + 1}`}
          onChange={event => changeCell(rowIndex + 1, index, event.target.value)} />
      </td>)}</tr>)}</tbody></table></div>
      {error && <p className="markdown-editing-form-error" role="alert">{markdownEditingError(error, t)}</p>}
      <footer className="markdown-editing-form-actions"><button type="button" onClick={onCancel}>{t('app.cancel')}</button>
        <button type="submit" disabled={!canSubmit}>{t(dialog.actionID === 'table.resize' ? 'app.save' : 'app.markdown_insert')}</button></footer>
    </form>
  </dialog>;
}
