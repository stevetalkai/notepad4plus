// Fixed main dialog limits and default inserted table content. "Column n" is
// original document content, not an untranslated interface label.
export const TABLE_ALIGNMENTS = ['left', 'center', 'right'];
export const validTableNumber = value => String(value).trim() !== '' && Number.isFinite(Number(value));
export const tableNumber = (value, max, fallback = 3) => Math.max(1, Math.min(max, Number.isFinite(Number(value)) ? Math.round(Number(value)) : fallback));
export function tableCellsForSize(sourceCells, rows, columns) {
  return Array.from({ length: rows }, (_, rowIndex) => Array.from({ length: columns }, (_, columnIndex) => {
    const row = Array.isArray(sourceCells?.[rowIndex]) ? sourceCells[rowIndex] : [];
    return Object.hasOwn(row, columnIndex) ? String(row[columnIndex] ?? '') : rowIndex === 0 ? `Column ${columnIndex + 1}` : '';
  }));
}
export const tableAlignmentsForSize = (source, columns) => Array.from({ length: columns }, (_, index) => TABLE_ALIGNMENTS.includes(source?.[index]) ? source[index] : 'left');
