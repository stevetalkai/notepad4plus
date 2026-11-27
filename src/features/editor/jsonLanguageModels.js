// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/jsoncSupport.js。
// 文档 URI 保持不变，JSONC schema 只匹配当前有效 JSONC 模型的 opaque URI。
const JSONC_SCHEMA_URI = 'inmemory://notepad/schemas/jsonc';

export function isJSONCFileName(fileName) {
  if (typeof fileName !== 'string') return false;
  return (fileName.trim().replace(/\\/g, '/').split('/').pop() ?? '').toLowerCase().endsWith('.jsonc');
}

export function configureJSONCSupport(monaco) {
  const defaults = monaco?.languages?.json?.jsonDefaults;
  if (!defaults?.setDiagnosticsOptions) return false;
  const options = defaults.diagnosticsOptions ?? {};
  const schemas = Array.isArray(options.schemas) ? options.schemas : [];
  const fileMatch = monaco.editor.getModels()
    .filter(model => !model.isDisposed() && model.getLanguageId() === 'json' && model.jsoncDocument)
    .map(model => model.uri.toString()).sort();
  const current = schemas.find(schema => schema?.uri === JSONC_SCHEMA_URI);
  if ((!current && !fileMatch.length)
    || (JSON.stringify(current?.fileMatch) === JSON.stringify(fileMatch)
      && current?.schema?.allowComments === true && current?.schema?.allowTrailingCommas === true)) return true;
  const remaining = schemas.filter(schema => schema?.uri !== JSONC_SCHEMA_URI);
  defaults.setDiagnosticsOptions({
    ...options,
    schemas: fileMatch.length ? [...remaining, {
      uri: JSONC_SCHEMA_URI, fileMatch,
      schema: { allowComments: true, allowTrailingCommas: true },
    }] : remaining,
  });
  return true;
}

export function registerJSONLanguageModels(monaco) {
  let disposed = false;
  let diagnostics = null;
  const refresh = () => { if (!disposed) configureJSONCSupport(monaco); };
  const subscriptions = [
    monaco.editor.onDidCreateModel(refresh),
    monaco.editor.onDidChangeModelLanguage(refresh),
    monaco.editor.onWillDisposeModel(model => {
      model.jsoncDocument = false;
      refresh();
    }),
  ];
  refresh();
  return {
    refresh,
    installDiagnostics(module) {
      if (!disposed && !diagnostics) diagnostics = module.registerJSON5Diagnostics(monaco);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      subscriptions.forEach(subscription => subscription.dispose());
      diagnostics?.dispose();
      // Remove only this support module's schema; other JSON defaults survive HMR.
      const defaults = monaco.languages.json?.jsonDefaults;
      if (defaults?.diagnosticsOptions?.schemas?.some(schema => schema?.uri === JSONC_SCHEMA_URI)) {
        defaults.setDiagnosticsOptions({ ...defaults.diagnosticsOptions,
          schemas: defaults.diagnosticsOptions.schemas.filter(schema => schema?.uri !== JSONC_SCHEMA_URI) });
      }
    },
  };
}
