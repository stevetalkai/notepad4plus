const loaders = {
  editor: () => import('monaco-editor/esm/vs/editor/editor.worker?worker'),
  json: () => import('monaco-editor/esm/vs/language/json/json.worker?worker'),
  typescript: () => import('monaco-editor/esm/vs/language/typescript/ts.worker?worker'),
  html: () => import('monaco-editor/esm/vs/language/html/html.worker?worker'),
  css: () => import('monaco-editor/esm/vs/language/css/css.worker?worker'),
  yaml: () => import('../yamlSchema/yaml.worker.js?worker'),
};
const modules = new Map();

export async function createEditorWorker(_, label) {
  const family = label === 'javascript' ? 'typescript'
    : ['handlebars', 'razor'].includes(label) ? 'html'
      : ['scss', 'less'].includes(label) ? 'css'
        : Object.prototype.hasOwnProperty.call(loaders, label) ? label : 'editor';
  if (!modules.has(family)) {
    const pending = loaders[family]().catch((error) => { modules.delete(family); throw error; });
    modules.set(family, pending);
  }
  const { default: WorkerConstructor } = await modules.get(family);
  const worker = new WorkerConstructor();
  if (family === 'yaml') {
    try {
      const { attachYAMLWorkerBridge } = await import('../yamlSchema/workerBridge.js');
      return await attachYAMLWorkerBridge(worker);
    } catch (error) {
      worker.terminate();
      throw error;
    }
  }
  return worker;
}
