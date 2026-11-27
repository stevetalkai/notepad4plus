import { documentText } from '../documents/formatOperations.js';
import { isLargeModel } from '../editor/performance.js';
import { detectLineEnding } from '../documents/lineEndings.js';

export function isJSONFormattingModel(model) {
  return !!model && !model.isDisposed() && !model.performanceLarge && !isLargeModel(model)
    && ['json', 'json5'].includes(model.getLanguageId());
}

function formatForModel(model, name) {
  return model.getLanguageId() === 'json5' || String(name).trim().toLowerCase().endsWith('.json5')
    ? 'json5' : model.jsoncDocument ? 'jsonc' : 'json';
}

function writable(session, documentId, entry, editor, model) {
  return !session.disposed && !session.restoring && !session.fileRenamePending
    && session.entries.get(documentId) === entry && entry.buffer === model
    && !editor.isDisposed?.() && editor.getModel() === model && !model.isDisposed()
    && !editor.getRawOptions().readOnly && !entry.metadata.readOnlyInEditor
    && !entry.metadata.saving && !session.saves.has(documentId) && !session.diskReads.has(documentId)
    && isJSONFormattingModel(model);
}

// Lazy parser imports can finish after a reload, rename, edit, or editor switch.
// Recheck the actual session entry and model before adding a single undo step.
export async function formatJSONEditorDocument({ session, documentId, editor,
  formatText = async (...args) => (await import('../jsonExplorer/core/formatDocument.js')).formatJSONDocumentText(...args) }) {
  const entry = session.entries.get(documentId), model = editor?.getModel();
  if (!entry || !model || !writable(session, documentId, entry, editor, model)) throw { code: 'documentBusy' };
  const source = documentText(entry), version = model.getAlternativeVersionId();
  const { revision, eol, name, path } = entry.metadata;
  const format = formatForModel(model, name);
  const result = await formatText(source, format);
  if (!writable(session, documentId, entry, editor, model) || model.getAlternativeVersionId() !== version
    || entry.metadata.revision !== revision || entry.metadata.eol !== eol || entry.metadata.name !== name
    || entry.metadata.path !== path || formatForModel(model, entry.metadata.name) !== format) throw { code: 'jsonFormatChanged' };
  if (!result.ok) throw { code: result.errorCode === 'invalid' ? 'jsonFormatInvalid' : 'jsonFormatFailed' };
  if (result.text === source) return { unchanged: true };
  const formattedEnding = detectLineEnding(result.text);
  entry.nextLineEnding = formattedEnding;
  model.replaceUndoable(result.text, formattedEnding);
  session.publish();
  session.startEditing(documentId);
  editor.focus();
  return { unchanged: false };
}
