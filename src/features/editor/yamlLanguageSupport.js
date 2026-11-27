import { createYAMLSupportController } from '../yamlSchema/supportController.js';
import { isLargeModel } from './performance.js';

// monaco-yaml permits one provider set. Document rules share that set instead
// of configuring a separate service for each editor or React render.
export const yamlSupportController = createYAMLSupportController();

// YAML syntax checking starts with the first YAML document that is not too large
// to analyze. Extensions may later update the options of the same service.
export function activateYAMLSupport(monaco, controller = yamlSupportController) {
  const check = model => {
    if (!model.isDisposed?.() && model.getLanguageId() === 'yaml' && !isLargeModel(model)) void controller.ensure(monaco);
  };
  monaco.editor.getModels().forEach(check);
  const subscriptions = [monaco.editor.onDidCreateModel(check),
    monaco.editor.onDidChangeModelLanguage(({ model }) => check(model))];
  return { dispose: () => subscriptions.forEach(subscription => subscription.dispose()) };
}
