export function createYAMLMonacoFacade(
  monaco,
  environment = globalThis.MonacoEnvironment
) {
  const createCoreWorker = monaco.editor.createWebWorker.bind(monaco.editor);
  const editor = Object.create(monaco.editor);

  const createYAMLWorker = (options = {}) => {
    const worker = Promise.resolve(
      environment?.getWorker?.(
        "workerMain.js",
        options.label || "yaml"
      )
    ).then((createdWorker) => {
      if (!createdWorker) {
        throw new Error("YAML worker could not be created");
      }
      createdWorker.postMessage("ignore");
      createdWorker.postMessage(options.createData);
      return createdWorker;
    });

    return createCoreWorker({
      worker,
      host: options.host,
      keepIdleModels: options.keepIdleModels,
    });
  };
  Object.defineProperty(editor, "createWebWorker", {
    configurable: true,
    enumerable: true,
    value: createYAMLWorker,
    writable: false,
  });
  // monaco-yaml bulk validation does not check the language of the models it enumerates.
  Object.defineProperty(editor, "getModels", {
    value: () => monaco.editor.getModels().filter(model => model.getLanguageId() === "yaml"),
  });

  const facade = Object.create(monaco);
  Object.defineProperty(facade, "editor", {
    configurable: true,
    enumerable: true,
    value: editor,
    writable: false,
  });
  return facade;
}
