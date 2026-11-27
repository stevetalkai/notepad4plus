// main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0: WebApp/src/searchEngine.js
// used deferred previews and 250-edit animation-frame batches.
// This owner adds cancellation when the captured Monaco model or document target changes.
export function createSearchLifecycle(editor, options = {}) {
  const timerOwner = globalThis.window ?? globalThis;
  const schedule = options.setTimeout ?? timerOwner.setTimeout.bind(timerOwner);
  const unschedule = options.clearTimeout ?? timerOwner.clearTimeout.bind(timerOwner);
  const frame = options.requestAnimationFrame ?? timerOwner.requestAnimationFrame?.bind(timerOwner)
    ?? ((callback) => schedule(callback, 0));
  const unframe = options.cancelAnimationFrame ?? timerOwner.cancelAnimationFrame?.bind(timerOwner)
    ?? unschedule;
  let disposed = false, generation = 0, editing = 0, watchedModel = null;
  let modelSubscription = null, invalidated = () => {}, pendingBatch = null;
  const timers = new Set(), frames = new Set();
  const version = (model) => model?.getVersionId?.();

  const cancel = () => {
    generation += 1;
    for (const id of timers) unschedule(id);
    for (const id of frames) unframe(id);
    timers.clear(); frames.clear();
    // A model-change listener can run inside pushEditOperations. Let its current
    // batch return and record the actual applied count before settling cancellation.
    if (!editing) pendingBatch?.finish(true);
  };
  const invalidate = () => { cancel(); invalidated(); };
  const modelChanged = editor.onDidChangeModel?.(invalidate);
  const editorDisposed = editor.onDidDispose?.(() => dispose());
  const watch = (model) => {
    if (watchedModel === model) return;
    modelSubscription?.dispose();
    watchedModel = model;
    modelSubscription = model?.onDidChangeContent?.(() => { if (!editing) invalidate(); });
  };
  const capture = () => {
    if (disposed || editor.isDisposed?.() === true || options.isCurrent?.() === false) return null;
    const model = editor.getModel();
    if (!model || model.isDisposed()) return null;
    watch(model);
    return { model, generation, version: version(model) };
  };
  const isCurrent = (target) => Boolean(target && !disposed && editor.isDisposed?.() !== true
    && target.generation === generation
    && editor.getModel() === target.model && !target.model.isDisposed()
    && target.version === version(target.model) && options.isCurrent?.() !== false);
  const edit = (target, callback) => {
    if (!isCurrent(target)) return false;
    editing += 1;
    try { callback(); } finally { editing -= 1; target.version = version(target.model); }
    return isCurrent(target);
  };
  const later = (target, callback, delay) => {
    let id;
    id = schedule(() => { timers.delete(id); if (isCurrent(target)) callback(); }, delay);
    timers.add(id);
    return id;
  };
  const batch = (target, edits, size) => new Promise((resolve) => {
    let nextIndex = 0, finished = false;
    const job = { finish(cancelled) {
      if (finished) return;
      finished = true;
      if (pendingBatch === job) pendingBatch = null;
      // Boundaries stay on the captured model, including a partially completed batch.
      if (nextIndex > 0 && !target.model.isDisposed()) target.model.pushStackElement?.();
      resolve({ replacedCount: nextIndex, cancelled });
    } };
    pendingBatch = job;
    if (!isCurrent(target)) { job.finish(true); return; }
    target.model.pushStackElement?.();
    const applyNext = () => {
      if (!isCurrent(target)) { job.finish(true); return; }
      const editsInBatch = edits.slice(nextIndex, nextIndex + size);
      const applied = edit(target, () => target.model.pushEditOperations([], editsInBatch, () => null));
      nextIndex += editsInBatch.length;
      if (!applied) { job.finish(true); return; }
      if (nextIndex >= edits.length) { job.finish(false); return; }
      let id;
      id = frame(() => { frames.delete(id); applyNext(); });
      frames.add(id);
    };
    applyNext();
  });
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    cancel(); invalidated(); modelSubscription?.dispose(); modelChanged?.dispose(); editorDisposed?.dispose();
    modelSubscription = null; watchedModel = null;
  };
  return {
    capture, isCurrent, edit, later, batch, cancel,
    isAlive: () => !disposed && editor.isDisposed?.() !== true && options.isCurrent?.() !== false,
    onInvalidate(callback) { invalidated = callback; },
    dispose,
  };
}
