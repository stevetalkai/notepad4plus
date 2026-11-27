import { documentText } from '../documents/formatOperations.js';
import { editorCommands } from './commandCatalog.js';
import { convertIndentation } from './textTransforms.js';
import { monacoLanguageId } from './languageCatalog.js';
import { monaco } from './runtime.js';
import { syncModelLanguage } from './models.js';
import { isJSONFormattingModel, formatJSONEditorDocument } from '../jsonFormatting/JSONFormatting.js';

export async function runEditorCommand({ id, session, documentId, editor, options, appearance, update }) {
  const command = editorCommands.find((item) => item.id === id);
  if (!command && id !== 'language' && id !== 'indent-size' && id !== 'word-wrap') return false;
  const entry = session.entries.get(documentId);
  const model = editor?.getModel();
  if (session.disposed || session.restoring || !entry || !model || model.isDisposed() || model !== entry.buffer) {
    throw { code: 'missingDocument' };
  }
  if (editor.getRawOptions().readOnly) throw { code: 'editorUnavailable' };
  if (command?.write && (entry.metadata.saving || session.diskReads.has(documentId))) throw { code: 'documentBusy' };
  if (id === 'format' && isJSONFormattingModel(model)) {
    await formatJSONEditorDocument({ session, documentId, editor });
    return true;
  }
  editor.focus();
  if (id === 'language') {
    if (options.language !== null && !monaco.languages.getLanguages().some(({ id: language }) => language === monacoLanguageId(options.language))) {
      throw { code: 'language' };
    }
    model.preferredLanguage = options.language;
    syncModelLanguage(model, entry.metadata.name);
    editor.refreshDocumentStatistics?.();
    session.publish();
  } else if (id === 'indent-size') {
    if (![2, 4, 6, 8].includes(options.size)) throw { code: 'indentation' };
    update({ tabSize: options.size });
  } else if (id === 'word-wrap') update({ wordWrap: !appearance.wordWrap });
  else if (id === 'select-all') editor.setSelection(model.getFullModelRange());
  else if (id === 'duplicate-line') duplicateCurrentLine(editor, model);
  else if (command.action) {
    if (command.folding && model.performanceLarge) throw { code: 'largeFileFolding' };
    if (['undo', 'redo'].includes(id)) editor.trigger('app-menu', id, null);
    else {
      const action = editor.getAction(command.action);
      if (!action?.isSupported()) throw { code: 'editorActionUnavailable' };
      await action.run();
    }
  } else {
    const original = documentText(entry);
    const converted = convertIndentation(original, appearance.tabSize ?? 4, id === 'spaces-to-tabs');
    if (converted !== original) {
      entry.nextLineEnding = entry.metadata.eol;
      model.replaceUndoable(converted, entry.metadata.eol);
      session.publish();
    }
  }
  session.startEditing(documentId);
  return true;
}

// main duplicates the current line, even if the selection covers several lines.
function duplicateCurrentLine(editor, model) {
  const position = editor.getPosition() ?? { lineNumber: 1, column: 1 };
  const line = position.lineNumber;
  const content = model.getLineContent(line);
  const last = line === model.getLineCount();
  const range = last ? new monaco.Range(line, model.getLineMaxColumn(line), line, model.getLineMaxColumn(line))
    : new monaco.Range(line + 1, 1, line + 1, 1);
  editor.pushUndoStop();
  editor.executeEdits('duplicate-line', [{ range, text: last ? model.getEOL() + content : content + model.getEOL(), forceMoveMarkers: true }]);
  editor.pushUndoStop();
  const next = { lineNumber: line + 1, column: Math.min(position.column, content.length + 1) };
  editor.setPosition(next);
  editor.revealPositionInCenterIfOutsideViewport(next);
}
