export function cancelWorkspaceRestore(platform) {
  try { return Promise.resolve(platform.cancelWorkspaceRestore?.()); }
  catch (error) { return Promise.reject(error); }
}

export function releaseWorkspaceRoot(store, root, allowCurrent = false) {
  if (!root || (!allowCurrent && store.root?.id === root.id)) return Promise.resolve();
  const release = store.platform.releaseWorkspace ?? store.platform.closeWorkspace;
  return Promise.resolve().then(() => release.call(store.platform, root.id));
}

export function initializeWorkspace(store) {
  if (store.disposed) return Promise.resolve(null);
  if (store.initializationRequest) return store.initializationRequest;
  const intent = store.intentGeneration;
  const current = () => !store.disposed && store.intentGeneration === intent;
  const shouldRestore = !!store.platform.restoreWorkspace && intent === 0 && !store.root;
  store.restoring = shouldRestore;
  const records = Promise.resolve().then(() => store.recordState.load()).catch(() => null);
  const restore = Promise.resolve().then(() => {
    if (!current() || !shouldRestore) return null;
    return store.platform.restoreWorkspace();
  }).then(async (result) => {
    if (!result) return null;
    if (!current()) {
      if (result.root) await releaseWorkspaceRoot(store, result.root);
      return null;
    }
    store.restoreWarning = result.warning ?? null;
    if (!result.root) { store.publish(); return null; }
    const root = await store.acceptRoot(result.root);
    if (current() && root && store.isCurrent(root)) {
      store.restored = true;
      store.restoredRootId = root.id;
      store.publish();
    }
    return root;
  }).catch((error) => {
    if (current()) { store.restoreWarning = error; store.publish(); }
    return null;
  }).finally(() => {
    if (current()) { store.restoring = false; store.publish(); }
  });
  store.initializationRequest = Promise.all([records, restore]).then(() => {
    if (!store.disposed) { store.initialized = true; store.publish(); }
    return store.disposed ? null : store.root;
  });
  store.publish();
  return store.initializationRequest;
}
