// Source: fixed main de52d696, ScriptTypes.hasReportContent and
// EditorViewModel.swift translatedScriptResultForSelection/applyingSelectionResult.
const invalidResult = () => ({ code: 'scriptInvalidResult' });
const optionalString = value => value === null || value === undefined || typeof value === 'string';
const coordinate = value => Number.isSafeInteger(value) && value >= 1;
const addCoordinate = (value, offset) => {
  if (!coordinate(value) || !Number.isSafeInteger(offset) || offset < 0 || offset > Number.MAX_SAFE_INTEGER - value) {
    throw { code: 'scriptUnsafeNumber' };
  }
  return value + offset;
};

export function normalizeScriptResult(raw) {
  if (!raw || !['success', 'failure'].includes(raw.status) || !['analyze', 'transform', 'hybrid'].includes(raw.mode)
    || typeof raw.text !== 'string' || typeof raw.shouldApplyText !== 'boolean'
    || (raw.mode === 'analyze' && raw.shouldApplyText) || (raw.mode === 'transform' && !raw.shouldApplyText)
    || !optionalString(raw.selection) || !optionalString(raw.copyText)
    || !Array.isArray(raw.logs) || raw.logs.length > 200 || raw.logs.some(log => typeof log !== 'string')
    || !Array.isArray(raw.diagnostics) || raw.diagnostics.length > 2000) throw invalidResult();
  let summary = null;
  if (raw.summary !== null && raw.summary !== undefined) {
    if (!raw.summary || typeof raw.summary.title !== 'string' || !optionalString(raw.summary.detail)) throw invalidResult();
    summary = Object.freeze({ title: raw.summary.title, detail: raw.summary.detail ?? null });
  }
  const diagnostics = raw.diagnostics.map(row => {
    if (!row || typeof row.id !== 'string' || !coordinate(row.line) || !coordinate(row.startColumn)
      || !coordinate(row.endColumn) || row.endColumn < row.startColumn
      || !['info', 'warning', 'error'].includes(row.severity) || typeof row.message !== 'string'
      || !optionalString(row.excerpt)) throw invalidResult();
    return Object.freeze({ id: row.id, line: row.line, startColumn: row.startColumn, endColumn: row.endColumn,
      severity: row.severity, message: row.message, excerpt: row.excerpt ?? null });
  });
  return Object.freeze({ status: raw.status, mode: raw.mode, text: raw.text, shouldApplyText: raw.shouldApplyText,
    selection: raw.selection ?? null, summary, diagnostics: Object.freeze(diagnostics),
    copyText: raw.copyText ?? null, logs: Object.freeze([...raw.logs]) });
}

export function translateScriptResult(result, input) {
  if (!input.selection || !result.diagnostics.length) return result;
  const diagnostics = result.diagnostics.map(row => {
    const line = addCoordinate(row.line, input.selectionRange.startLineNumber - 1);
    const offset = row.line <= 1 ? input.selectionRange.startColumn - 1 : 0;
    const startColumn = addCoordinate(row.startColumn, offset), endColumn = addCoordinate(row.endColumn, offset);
    return Object.freeze({ ...row, line, startColumn, endColumn });
  });
  return Object.freeze({ ...result, diagnostics: Object.freeze(diagnostics) });
}

export function hasScriptReport(result) {
  return !!result.summary || !!result.diagnostics.length || !!result.copyText || !!result.logs.length;
}

export function scriptModifiedText(result, input) {
  if (!result.shouldApplyText) return null;
  if (!input.selection) return result.text;
  if (!Number.isSafeInteger(input.startOffset) || !Number.isSafeInteger(input.endOffset)
    || input.startOffset < 0 || input.endOffset < input.startOffset || input.endOffset > input.text.length) throw invalidResult();
  return input.text.slice(0, input.startOffset) + result.text + input.text.slice(input.endOffset);
}
