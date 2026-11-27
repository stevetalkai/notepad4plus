import { XMLValidationController } from './XMLValidationController.js';

export const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
export async function settle() { for (let index = 0; index < 12; index++) await Promise.resolve(); }
export const result = (patch = {}) => ({ valid: true, issues: [], errorCode: null, unreadableResources: [], ...patch });
export const status = (request, phase = 'completed', output = result()) => ({ sessionId: request.sessionId,
  requestId: request.requestId, runId: `run-${request.requestId}`, phase, result: phase === 'completed' ? output : null });
export const context = (modelId, patch = {}) => ({ modelId, sessionId: `session-${modelId}`, mode: 'syntax',
  ruleName: null, restoreError: null, warning: null, ...patch });

export function fixture(overrides = {}, options = {}) {
  const timers = new Map(), calls = [], markers = [], sessionListeners = new Set(), splitListeners = new Set();
  const createModel = id => {
    const listeners = new Set();
    return { uri: { toString: () => id }, text: '<root/>', version: 1, language: 'xml', disposed: false,
      getValue() { return this.text; }, getVersionId() { return this.version; }, getLanguageId() { return this.language; },
      getLineCount: () => 1, getLineMaxColumn: () => 8, isDisposed() { return this.disposed; },
      validatePosition: value => value,
      onDidChangeContent(callback) { listeners.add(callback); return { dispose: () => listeners.delete(callback) }; },
      edit(text) { this.text = text; this.version++; listeners.forEach(callback => callback()); } };
  };
  const model = createModel('one.xml'), entry = { buffer: model, metadata: { name: 'one.xml' } };
  const session = { activeId: 'one', entries: new Map([['one', entry]]),
    subscribe(callback) { sessionListeners.add(callback); return () => sessionListeners.delete(callback); } };
  let shown = model, blocked = false;
  const editor = { getModel: () => shown, setPosition: value => calls.push(['position', value]),
    revealLineInCenter: line => calls.push(['reveal', line]), focus: () => calls.push(['focus']) };
  const split = { primaryEditor: { current: editor }, subscribe(callback) { splitListeners.add(callback); return () => splitListeners.delete(callback); } };
  const platform = {
    getXMLContext: async ({ modelId }) => context(modelId),
    startXMLValidation: async request => { calls.push(['start', request]); return status(request); },
    readXMLValidation: async () => { throw new Error('unexpected poll'); },
    cancelXMLValidation: async request => { calls.push(['cancel', request]); },
    finishXMLValidation: async request => { calls.push(['finish', request]); },
    releaseXMLContext: async request => { calls.push(['release', request]); }, ...overrides,
  };
  const monaco = { MarkerSeverity: { Error: 8 }, editor: { setModelMarkers: (...args) => markers.push(args),
    onDidChangeModelLanguage: () => ({ dispose() {} }), onWillDisposeModel: () => ({ dispose() {} }) } };
  const controller = new XMLValidationController({ session, split, monaco, platform, getBlocked: () => blocked,
    setTimer: callback => { const id = {}; timers.set(id, callback); return id; }, clearTimer: id => timers.delete(id), ...options });
  controller.connect();
  return { controller, platform, session, split, model, entry, calls, markers, timers, createModel,
    setBlocked(value) { blocked = value; controller.reconcile(); },
    activate(id, next) { shown = next; session.activeId = id; controller.reconcile(); } };
}
