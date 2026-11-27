// Tests use Monaco's real text model, interval tree and undo service, without a DOM/editor runtime.
import { TextModel } from '../../../node_modules/monaco-editor/esm/vs/editor/common/model/textModel.js';
import { LanguageService } from '../../../node_modules/monaco-editor/esm/vs/editor/common/services/languageService.js';
import { LanguageConfigurationService } from '../../../node_modules/monaco-editor/esm/vs/editor/common/languages/languageConfigurationRegistry.js';
import { UndoRedoService } from '../../../node_modules/monaco-editor/esm/vs/platform/undoRedo/common/undoRedoService.js';
import { URI } from '../../../node_modules/monaco-editor/esm/vs/base/common/uri.js';

let sequence = 0;
const none = () => ({ dispose() {} });
export function annotationModel(text, id = `annotation-test-${++sequence}`) {
  const language = new LanguageService();
  const configuration = new LanguageConfigurationService({ onDidChangeConfiguration: none, getValue: () => ({}) }, language);
  const undo = new UndoRedoService({}, {});
  const instantiation = { createInstance(Constructor, ...args) {
    return new Constructor(...args, language, configuration, instantiation, { supportsLanguage: () => false });
  } };
  const model = new TextModel(text, 'plaintext', TextModel.DEFAULT_CREATION_OPTIONS,
    URI.parse(`inmemory://annotation-tests/${id}`), undo, language, configuration, instantiation);
  const dispose = model.dispose.bind(model);
  model.dispose = () => { dispose(); language.dispose(); configuration.dispose(); };
  return model;
}

export function editModel(model, range, text) {
  model.pushStackElement();
  model.pushEditOperations([], [{ range, text }], () => null);
  model.pushStackElement();
}

export function memoryStorage(seed = {}) {
  const values = new Map(Object.entries(seed));
  return { values, getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value) };
}
