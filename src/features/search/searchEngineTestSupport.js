// Monaco's actual TextModel supplies search, interval decorations, edit ordering and undo.
import { annotationModel } from '../annotations/annotationTestSupport.js';
import { createSearchEngine } from './searchEngine.js';

export function searchFixture(text, options = {}) {
  const models = [annotationModel(text)];
  let model = models[0], selection = null, disposed = false;
  const callbacks = { model: new Set(), dispose: new Set() };
  const events = [], selections = [], reveals = [], decorations = [];
  let focusCount = 0;
  const subscribe = (kind, callback) => {
    callbacks[kind].add(callback);
    return { dispose: () => callbacks[kind].delete(callback) };
  };
  const editor = {
    getModel: () => model, getSelection: () => selection, isDisposed: () => disposed,
    setSelection(range) { selection = range; selections.push(range); },
    revealRangeInCenter(range) { reveals.push(range); },
    focus() { focusCount += 1; },
    deltaDecorations(oldIds, entries) {
      decorations.push({ model, oldIds, entries });
      return model.deltaDecorations(oldIds, entries);
    },
    onDidChangeModel: (callback) => subscribe('model', callback),
    onDidDispose: (callback) => subscribe('dispose', callback),
  };
  const engine = createSearchEngine(editor, (name, payload) => events.push({ name, payload }), options);
  return {
    engine, editor, events, selections, reveals, decorations, callbacks,
    get model() { return model; }, get selection() { return selection; },
    get focusCount() { return focusCount; },
    last(name = 'searchResult') { return events.findLast((event) => event.name === name)?.payload; },
    setModel(nextText) {
      const next = typeof nextText === 'string' ? annotationModel(nextText) : nextText;
      if (next && !models.includes(next)) models.push(next);
      model = next; selection = null;
      callbacks.model.forEach((callback) => callback());
      return next;
    },
    disposeEditor() { disposed = true; callbacks.dispose.forEach((callback) => callback()); },
    dispose() { engine.dispose(); models.forEach((entry) => { if (!entry.isDisposed()) entry.dispose(); }); },
  };
}

export function scheduledSearchFixture(text, options = {}) {
  const timers = new Map(), frames = new Map();
  let id = 0;
  const fixture = searchFixture(text, { ...options,
    setTimeout(callback, delay) { const key = ++id; timers.set(key, { callback, delay }); return key; },
    clearTimeout: (key) => timers.delete(key),
    requestAnimationFrame(callback) { const key = ++id; frames.set(key, callback); return key; },
    cancelAnimationFrame: (key) => frames.delete(key),
  });
  return Object.assign(fixture, {
    timers, frames,
    runTimer() { const [key, { callback }] = timers.entries().next().value; timers.delete(key); callback(); },
    runFrame() { const [key, callback] = frames.entries().next().value; frames.delete(key); callback(); },
  });
}
