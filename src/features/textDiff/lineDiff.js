// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0,
// Sources/Core/Diff/TextDiffEngine.swift:195-469. Statistics are computed from
// all rows before the original context folding and visible-row limit.
import { linearSpaceMyers } from './linearSpaceMyers.js';

const row = (kind, oldLineNumber, newLineNumber, text) => ({
  kind, oldLineNumber, newLineNumber, text, omittedLineCount: 0, omittedTextKey: null,
});
const omitted = (count, key) => ({ ...row('omitted', null, null, ''), omittedLineCount: count, omittedTextKey: key });
const splitLines = text => text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');

function buildFullRows(original, updated, oldKeys, newKeys, changes) {
  const removals = new Set(changes.removals), insertions = new Set(changes.insertions), rows = [];
  let oldIndex = 0, newIndex = 0;
  while (oldIndex < original.length || newIndex < updated.length) {
    if (removals.delete(oldIndex)) {
      rows.push(row('removed', oldIndex + 1, null, original[oldIndex])); oldIndex++; continue;
    }
    if (insertions.delete(newIndex)) {
      rows.push(row('added', null, newIndex + 1, updated[newIndex])); newIndex++; continue;
    }
    if (oldIndex < original.length && newIndex < updated.length) {
      if (oldKeys[oldIndex] === newKeys[newIndex]) {
        rows.push(row('unchanged', oldIndex + 1, newIndex + 1, original[oldIndex]));
      } else {
        rows.push(row('removed', oldIndex + 1, null, original[oldIndex]));
        rows.push(row('added', null, newIndex + 1, updated[newIndex]));
      }
      oldIndex++; newIndex++; continue;
    }
    if (oldIndex < original.length) {
      rows.push(row('removed', oldIndex + 1, null, original[oldIndex])); oldIndex++; continue;
    }
    rows.push(row('added', null, newIndex + 1, updated[newIndex])); newIndex++;
  }
  return rows;
}

function collapseUnchangedRows(rows, contextLineCount, hasChanges) {
  if (!hasChanges) return rows;
  const keep = new Uint8Array(rows.length);
  for (let index = 0; index < rows.length; index++) {
    if (rows[index].kind === 'unchanged') continue;
    keep.fill(1, Math.max(0, index - contextLineCount), Math.min(rows.length, index + contextLineCount + 1));
  }
  const collapsed = [];
  let index = 0;
  while (index < rows.length) {
    if (keep[index]) { collapsed.push(rows[index++]); continue; }
    const start = index;
    while (index < rows.length && !keep[index]) index++;
    collapsed.push(omitted(index - start, 'app.collapsed_placeholder_unchanged_lines'));
  }
  return collapsed;
}

function trimRows(rows, maxRows) {
  if (rows.length <= maxRows) return rows;
  const headCount = Math.floor(maxRows / 2), tailCount = maxRows - headCount - 1;
  return [...rows.slice(0, headCount), omitted(rows.length - headCount - tailCount, 'app.omitted_placeholder_lines_in_diff_preview'),
    ...rows.slice(rows.length - tailCount)];
}

export function computeLineDiff(original, modified, options = {}) {
  if (typeof original !== 'string' || typeof modified !== 'string') throw new TypeError('Line diff requires strings');
  const context = options.contextLineCount ?? 3, maxRows = options.maxVisibleRows ?? 600;
  if (!Number.isSafeInteger(context) || !Number.isSafeInteger(maxRows)) throw new TypeError('Line diff options require integer counts');
  const oldLines = splitLines(original), newLines = splitLines(modified);
  // Swift String == uses canonical Unicode equivalence. NFC is a comparison key
  // only; original and added row text retain each input's exact spelling.
  const oldKeys = oldLines.map(line => line.normalize('NFC')), newKeys = newLines.map(line => line.normalize('NFC'));
  const full = buildFullRows(oldLines, newLines, oldKeys, newKeys, linearSpaceMyers(oldKeys, newKeys));
  const summary = { addedLines: 0, removedLines: 0, unchangedLines: 0, changedLines: 0, hasChanges: false };
  for (const item of full) {
    if (item.kind === 'added') summary.addedLines++;
    else if (item.kind === 'removed') summary.removedLines++;
    else summary.unchangedLines++;
  }
  summary.changedLines = summary.addedLines + summary.removedLines;
  summary.hasChanges = summary.changedLines > 0;
  const rows = trimRows(collapseUnchangedRows(full, Math.max(0, context), summary.hasChanges), Math.max(80, maxRows))
    .map((item, id) => ({ id, ...item }));
  return { rows, summary };
}
