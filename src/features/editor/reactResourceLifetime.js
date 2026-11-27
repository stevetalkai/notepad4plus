// Unlike useMemo, a ref is retained when Fast Refresh invalidates dependency
// comparisons. Effects still disconnect normally; synchronous effect replay
// cancels disposal before the next microtask, preserving model-owned history.
export function getStableResource(ref, dependencies, create, dispose = (resource) => resource.dispose()) {
  const previous = ref.current;
  if (previous && previous.dependencies.length === dependencies.length
    && dependencies.every((value, index) => Object.is(value, previous.dependencies[index]))) return previous;
  const resource = create();
  let generation = 0, disposed = false;
  const retain = () => {
    if (disposed) throw new Error('Cannot retain a disposed React resource');
    const ticket = ++generation;
    let released = false;
    return () => {
      if (released || ticket !== generation) return;
      released = true;
      const pending = ++generation;
      queueMicrotask(() => {
        if (disposed || generation !== pending) return;
        disposed = true;
        dispose(resource);
      });
    };
  };
  ref.current = { dependencies: [...dependencies], resource, retain };
  return ref.current;
}
