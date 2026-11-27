// The coordinator only installs language resources. It never changes a model,
// so an import completing after a tab closes or changes language is harmless.
export function registerLanguageResources({ languages, definitions, services = [], onError = console.error }) {
  const disposables = [];
  const grammars = new Map();
  const serviceLoads = new Map();
  const configurations = new Set();
  const registeredIds = new Set(languages.getLanguages?.().map(({ id }) => id) ?? []);
  const byId = new Map(definitions.map((definition) => [definition.id, definition]));
  const serviceById = new Map(services.flatMap((service) => service.ids.map((id) => [id, service])));
  let disposed = false;

  function loadOnce(cache, key, load) {
    if (disposed) return Promise.resolve(null);
    if (!cache.has(key)) {
      const pending = Promise.resolve().then(load).catch((error) => {
        cache.delete(key);
        throw error;
      });
      cache.set(key, pending);
    }
    return cache.get(key);
  }

  function loadGrammar(id) {
    const definition = byId.get(id);
    if (!definition?.load) return Promise.resolve(null);
    return loadOnce(grammars, id, definition.load).then((grammar) => {
      if (!disposed && grammar?.conf && !configurations.has(id)) {
        configurations.add(id);
        disposables.push(languages.setLanguageConfiguration(id, grammar.conf));
      }
      return grammar;
    });
  }

  function loadService(id) {
    const service = serviceById.get(id);
    return service ? loadOnce(serviceLoads, service, service.load) : Promise.resolve(null);
  }

  for (const { load, ...definition } of definitions) {
    // Language IDs are available synchronously for model creation and menus.
    if (!registeredIds.has(definition.id)) {
      languages.register(definition);
      registeredIds.add(definition.id);
    }
    if (load) {
      disposables.push(languages.registerTokensProviderFactory(definition.id, {
        create: async () => (await loadGrammar(definition.id))?.language ?? null,
      }));
      disposables.push(languages.onLanguageEncountered(definition.id, () => {
        loadGrammar(definition.id).catch(onError);
      }));
    }
  }
  for (const id of serviceById.keys()) {
    disposables.push(languages.onLanguage(id, () => { loadService(id).catch(onError); }));
  }

  return {
    load: async (id) => {
      await Promise.all([loadGrammar(id), loadService(id)]);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      disposables.forEach((subscription) => subscription?.dispose());
      disposables.length = 0;
      configurations.clear();
      grammars.clear();
      serviceLoads.clear();
    },
  };
}
