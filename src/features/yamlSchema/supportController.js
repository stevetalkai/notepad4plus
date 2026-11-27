// Source: main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0 WebApp/src/yaml/supportController.js
export function createYAMLSupportController(
  loadSupport = () => import("./support.js")
) {
  let disposed = false;
  let instance = null;
  let pending = null;

  const ensure = async (monaco) => {
    if (disposed) {
      return null;
    }
    if (instance) {
      return instance;
    }
    if (!pending) {
      pending = loadSupport()
        .then(({ configureYAMLSupport }) => configureYAMLSupport(monaco))
        .then((configured) => {
          if (disposed) {
            configured?.dispose?.();
            return null;
          }
          instance = configured;
          return instance;
        })
        .finally(() => {
          pending = null;
        });
    }
    return pending;
  };

  return {
    ensure,
    async update(monaco, options) {
      const configured = await ensure(monaco);
      return configured?.update?.(options);
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      instance?.dispose?.();
      instance = null;
    },
  };
}
