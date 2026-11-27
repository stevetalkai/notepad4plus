import { computeLineDiff } from './lineDiff.js';
import { buildSideBySideRows } from './sideBySideRows.js';

export function calculateTextDiff(original, modified, options) {
  const result = computeLineDiff(original, modified, options);
  return { ...result, pairedRows: buildSideBySideRows(result.rows) };
}
