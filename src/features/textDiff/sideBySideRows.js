import { computeInlineDiff } from './inlineDiff.js';

// Fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0:
// Sources/UI/Components/ScriptDiffPreviewSheet.swift:301–392.
export function buildSideBySideRows(rows) {
  const output = [];
  let index = 0;
  const append = (oldRow = null, newRow = null) => {
    const inline = oldRow?.kind === 'removed' && newRow?.kind === 'added'
      ? computeInlineDiff(oldRow.text, newRow.text) : null;
    output.push({
      id: output.length,
      kind: 'pair',
      oldRow,
      newRow,
      oldSegments: inline?.oldSegments ?? null,
      newSegments: inline?.newSegments ?? null,
    });
  };
  const collect = (kind) => {
    const collected = [];
    while (index < rows.length && rows[index].kind === kind) {
      collected.push(rows[index]);
      index += 1;
    }
    return collected;
  };
  while (index < rows.length) {
    const row = rows[index];
    switch (row.kind) {
      case 'omitted':
        output.push({ id: output.length, kind: 'omitted',
          omittedLineCount: row.omittedLineCount, omittedTextKey: row.omittedTextKey });
        index += 1;
        break;
      case 'unchanged':
        append(row, row);
        index += 1;
        break;
      case 'removed': {
        const removed = collect('removed');
        const added = collect('added');
        for (let pair = 0; pair < Math.max(removed.length, added.length); pair += 1) {
          append(removed[pair] ?? null, added[pair] ?? null);
        }
        break;
      }
      case 'added':
        for (const added of collect('added')) append(null, added);
        break;
      default:
        throw new TypeError('Unknown text-diff row kind');
    }
  }
  return output;
}
