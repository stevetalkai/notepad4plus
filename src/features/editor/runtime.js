import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import 'monaco-editor/esm/vs/editor/contrib/find/browser/findController';
import 'monaco-editor/esm/vs/editor/contrib/contextmenu/browser/contextmenu';
import 'monaco-editor/esm/vs/editor/contrib/suggest/browser/suggestController';
import 'monaco-editor/esm/vs/editor/contrib/comment/browser/comment';
import 'monaco-editor/esm/vs/editor/contrib/folding/browser/folding';
import 'monaco-editor/esm/vs/editor/contrib/format/browser/formatActions';
import 'monaco-editor/esm/vs/editor/contrib/linesOperations/browser/linesOperations';
import 'monaco-editor/esm/vs/editor/contrib/multicursor/browser/multicursor';
import 'monaco-editor/esm/vs/editor/contrib/wordOperations/browser/wordOperations';
import 'monaco-editor/esm/vs/editor/standalone/browser/quickAccess/standaloneGotoLineQuickAccess';
import 'monaco-editor/esm/vs/editor/standalone/browser/quickAccess/standaloneGotoSymbolQuickAccess';
import { basicLanguageDefinitions } from './basicLanguageDefinitions.js';
import { createRichLanguageServices } from './richLanguageServices.js';
import { registerJSONLanguageModels } from './jsonLanguageModels.js';
import { installLanguageReplay } from './languageReplay.js';
import { registerLanguageResources } from './languageResources.js';
import { createEditorWorker } from './workerResources.js';
import { registerDocumentSymbols } from './documentSymbols.js';
import { registerEditorThemes } from '../themes/editorThemes.js';
import { registerBuildLanguages } from '../buildLanguages/index.js';

const previousEnvironment = globalThis.MonacoEnvironment;
const environment = { ...previousEnvironment, getWorker: createEditorWorker };
globalThis.MonacoEnvironment = environment;
const jsonSupport = registerJSONLanguageModels(monaco);
let yamlSupport;
const services = createRichLanguageServices({
  onJSONLoaded: () => jsonSupport.refresh(),
  onJSON5Loaded: (module) => jsonSupport.installDiagnostics(module),
  onYAMLLoaded: async ({ yamlSupportController }) => {
    yamlSupport = yamlSupportController;
    await yamlSupport.ensure(monaco);
  },
});
const replay = installLanguageReplay(monaco.languages, services.flatMap(({ ids }) => ids),
  monaco.editor.getModels().filter((model) => !model.isDisposed()).map((model) => model.getLanguageId()));
const resources = registerLanguageResources({
  languages: monaco.languages, definitions: basicLanguageDefinitions, services,
});
const symbols = registerDocumentSymbols(monaco);
const buildLanguages = registerBuildLanguages(monaco);

// Ordinary model APIs remain synchronous. This promise is useful to callers
// that explicitly need a language's providers before running an action.
export const loadLanguageResources = (id) => resources.load(id);

registerEditorThemes(monaco);

export { monaco };

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    resources.dispose();
    replay.dispose();
    symbols.dispose();
    buildLanguages.dispose();
    jsonSupport.dispose();
    yamlSupport?.dispose();
    if (globalThis.MonacoEnvironment === environment) globalThis.MonacoEnvironment = previousEnvironment;
  });
  // Official contribution modules own long-lived provider registrations. A
  // runtime change reloads the page instead of keeping cached providers alive.
  import.meta.hot.accept(() => globalThis.location.reload());
}
