// Integration tests use real DocumentSession, SplitEditors and Monaco TextModels.
import { DocumentSession } from '../documents/DocumentSession.js';
import { SplitEditors } from '../split/SplitEditors.js';
import { annotationModel, memoryStorage } from '../annotations/annotationTestSupport.js';
import { attachBufferFormatting } from '../editor/bufferFormatting.js';
import { EditorSearchController } from './EditorSearchController.js';
import { createSearchEngine } from './searchEngine.js';

export function searchControllerFixture({ documents = [{ id: 'source', name: 'source.txt', text: 'a' }],
  blocked = false, platform = {}, storage = memoryStorage(), captureInputFocus, onReplacementCompleted } = {}) {
  let sequence = 0, clockId = 0;
  const models = [], clipboardWrites = [], engines = [], extracted = [];
  const timers = new Map(), frames = new Map();
  const state = { blocked };
  const session = new DocumentSession({ makeId: () => `extracted-${++sequence}`,
    createBuffer(file) { const model = attachBufferFormatting(annotationModel(file.text), file); models.push(model); return model; },
    platform: { async writeClipboardText(request) { clipboardWrites.push(request); }, ...platform } });
  documents.forEach((file) => session.add(file));
  session.activate(documents[0].id);
  const split = new SplitEditors(session);
  let controller;
  const makeEditor = () => {
    let model = null, selection = null, readOnly = false, focusCount = 0;
    const changes = new Set(), disposal = new Set(), reveals = [];
    return {
      getModel: () => model, getSelection: () => selection,
      getRawOptions: () => ({ readOnly: readOnly || !!controller?.snapshot.busy }),
      setReadOnly(value) { readOnly = value; controller?.reconcile(); },
      setModel(next) {
        if (model === next) return;
        model = next; selection = null; changes.forEach((listener) => listener());
      },
      setSelection(next) { selection = next; },
      revealRangeInCenter(range) { reveals.push(range); },
      focus() { focusCount += 1; },
      get focusCount() { return focusCount; }, reveals,
      deltaDecorations(oldIds, entries) { return model.deltaDecorations(oldIds, entries); },
      onDidChangeModel(listener) { changes.add(listener); return { dispose: () => changes.delete(listener) }; },
      onDidDispose(listener) { disposal.add(listener); return { dispose: () => disposal.delete(listener) }; },
    };
  };
  const primary = makeEditor(), secondary = makeEditor();
  split.primaryEditor.current = primary; split.secondaryEditor.current = secondary;
  const installModels = () => {
    primary.setModel(session.getBuffer(session.activeId));
    secondary.setModel(session.getBuffer(split.secondaryId));
  };
  installModels();
  split.connect();
  const unsubscribeModels = session.subscribe(installModels);
  const unsubscribeSplit = split.subscribe(() => { installModels(); controller?.reconcile(); });
  controller = new EditorSearchController({ session, getTarget: split.resolveTarget,
    getBlocked: () => state.blocked, storage, captureInputFocus, onReplacementCompleted,
    onExtracted(id) { extracted.push(id); split.focus('primary'); },
    engineFactory(editor, callback, options) {
      const engine = createSearchEngine(editor, callback, { ...options,
        setTimeout(callback, delay) { const id = ++clockId; timers.set(id, { callback, delay }); return id; },
        clearTimeout: (id) => timers.delete(id),
        requestAnimationFrame(callback) { const id = ++clockId; frames.set(id, callback); return id; },
        cancelAnimationFrame: (id) => frames.delete(id),
      });
      engines.push(engine); return engine;
    } });
  controller.connect();
  return {
    session, split, primary, secondary, controller, state, storage, clipboardWrites, engines, extracted, timers, frames,
    get entry() { return session.entries.get(documents[0].id); },
    get model() { return session.getBuffer(documents[0].id); },
    open(query = 'a', replaceText = 'X') { controller.openSearch(); controller.setQuery(query); controller.setReplaceText(replaceText); },
    runFrame() { const [id, callback] = frames.entries().next().value; frames.delete(id); callback(); },
    runFrames() { let count = 0; while (frames.size) { this.runFrame(); count++; } return count; },
    runTimer() { const [id, { callback }] = timers.entries().next().value; timers.delete(id); callback(); },
    runTimers() { let count = 0; while (timers.size) { this.runTimer(); count++; } return count; },
    dispose() {
      controller.dispose(); unsubscribeModels(); unsubscribeSplit(); split.dispose(); session.dispose();
      models.forEach((model) => { if (!model.isDisposed()) model.dispose(); });
    },
  };
}

export function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

export async function flushSearchMicrotasks() {
  await Promise.resolve(); await Promise.resolve();
}
