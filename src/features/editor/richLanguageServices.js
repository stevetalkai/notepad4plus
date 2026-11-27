// Loading the official contributions keeps their defaults, diagnostics and
// worker APIs intact. languageReplay also activates already encountered IDs.
export function createRichLanguageServices({ onJSONLoaded = () => {}, onJSON5Loaded = () => {}, onYAMLLoaded = () => {} } = {}) {
  return [
  { ids: ['json'], load: async () => {
    await import('monaco-editor/esm/vs/language/json/monaco.contribution');
    await import('monaco-editor/esm/vs/language/json/jsonMode');
    onJSONLoaded();
  } },
  { ids: ['json5'], load: async () => {
    onJSON5Loaded(await import('./jsonLanguageDiagnostics.js'));
  } },
  { ids: ['yaml'], load: async () => {
    await onYAMLLoaded(await import('./yamlLanguageSupport.js'));
  } },
  { ids: ['typescript', 'javascript'], load: async () => {
    await import('monaco-editor/esm/vs/language/typescript/monaco.contribution');
    await import('monaco-editor/esm/vs/language/typescript/tsMode');
  } },
  { ids: ['html', 'handlebars', 'razor'], load: async () => {
    await import('monaco-editor/esm/vs/language/html/monaco.contribution');
    await import('monaco-editor/esm/vs/language/html/htmlMode');
  } },
  { ids: ['css', 'scss', 'less'], load: async () => {
    await import('monaco-editor/esm/vs/language/css/monaco.contribution');
    await import('monaco-editor/esm/vs/language/css/cssMode');
  } },
  ];
}

export const richLanguageServices = createRichLanguageServices();
