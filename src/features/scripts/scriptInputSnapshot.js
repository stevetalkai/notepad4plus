import { isEditorTargetValid } from '../split/editorTarget.js';

// Source: fixed main de52d696, WebApp/App.jsx requestSelectionSnapshot and
// EditorViewModel.swift executeScript/detectEOL. Offsets stay in model UTF-16.
export function scriptEol(text) {
  return text.includes('\r\n') ? '\r\n' : text.includes('\r') ? '\r' : '\n';
}

export function sameScriptTarget(left, right) {
  return left?.documentId === right?.documentId && left?.model === right?.model
    && left?.editor === right?.editor && left?.role === right?.role;
}

const emptySelection = range => typeof range.isEmpty === 'function' ? range.isEmpty()
  : range.startLineNumber === range.endLineNumber && range.startColumn === range.endColumn;

export function captureScriptInput({ session, target, selection = false, params = {} }) {
  if (!isEditorTargetValid(session, target) || target.editor.isDisposed?.()) throw { code: 'editorUnavailable' };
  if (!params || typeof params !== 'object' || Array.isArray(params)) throw { code: 'scriptInvalidContext' };
  const frozenParams = {};
  for (const [key, value] of Object.entries(params)) {
    if (typeof value !== 'string') throw { code: 'scriptInvalidContext' };
    Object.defineProperty(frozenParams, key, { value, enumerable: true });
  }
  const entry = session.entries.get(target.documentId), model = target.model;
  const text = model.getValue();
  let range = null, startOffset = 0, endOffset = text.length, selectedText = '';
  if (selection) {
    const selections = target.editor.getSelections?.() ?? [target.editor.getSelection?.()];
    const nonEmpty = selections.filter(value => value && !emptySelection(value));
    if (nonEmpty.length !== 1) throw { code: 'scriptSelectionRequired' };
    const chosen = nonEmpty[0];
    range = Object.freeze({ startLineNumber: chosen.startLineNumber, startColumn: chosen.startColumn,
      endLineNumber: chosen.endLineNumber, endColumn: chosen.endColumn });
    const validated = model.validateRange(range);
    if (Object.keys(range).some(key => range[key] !== validated[key])) throw { code: 'scriptSelectionRequired' };
    startOffset = model.getOffsetAt({ lineNumber: range.startLineNumber, column: range.startColumn });
    endOffset = model.getOffsetAt({ lineNumber: range.endLineNumber, column: range.endColumn });
    selectedText = model.getValueInRange(range);
    if (startOffset < 0 || endOffset <= startOffset || endOffset > text.length
      || text.slice(startOffset, endOffset) !== selectedText) throw { code: 'scriptSelectionRequired' };
  }
  const context = Object.freeze({ text: selection ? selectedText : text, selection: selectedText,
    cursor: Object.freeze({ line: range?.startLineNumber ?? 1, column: range?.startColumn ?? 1 }),
    fileName: entry.metadata.name || 'CurrentFile.txt', eol: scriptEol(text), params: Object.freeze(frozenParams),
    api: Object.freeze({ replaceAllHint: 'ctx.text = ctx.text.split(from).join(to)',
      normalizeEolHint: 'ctx.text.replace(/\\r\\n|\\r|\\n/g, ctx.eol)' }) });
  return { documentId: target.documentId, role: target.role, editor: target.editor, model, entry,
    target: Object.freeze({ ...target }), revision: entry.metadata.revision, modelVersion: model.getVersionId(),
    text, fileName: context.fileName, selection: !!selection, selectionRange: range,
    startOffset, endOffset, context, invalidated: false };
}

export function isScriptTargetCurrent(session, input, target) {
  return !!input && !input.invalidated && isEditorTargetValid(session, input.target)
    && !input.editor.isDisposed?.() && sameScriptTarget(input.target, target)
    && session.entries.get(input.documentId) === input.entry
    && (input.entry.metadata.name || 'CurrentFile.txt') === input.fileName;
}

export function isScriptInputCurrent(session, input, target) {
  return isScriptTargetCurrent(session, input, target) && input.entry.metadata.revision === input.revision
    && input.model.getVersionId() === input.modelVersion && input.model.getValue() === input.text;
}
