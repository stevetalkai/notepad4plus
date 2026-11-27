// UI behavior: fixed main de52d696 WebApp/src/xml/validationController.js.
import { XMLRuntimeClient } from './XMLRuntimeClient.js';
import { acceptXMLContext, XML_MARKER_OWNER, MAX_XML_BYTES, XML_MODES, localUnreadableResources } from './xmlValidationState.js';
import { getLocale } from '../../i18n/localeStore.js';

export class XMLValidationController {
  constructor({ session, split, monaco, platform = session.platform, getBlocked = () => false,
    delay = 500, setTimer = (fn, ms) => globalThis.setTimeout(fn, ms), clearTimer = id => globalThis.clearTimeout(id), runtime }) {
    Object.assign(this, { session, split: split.controller ?? split, monaco, platform, getBlocked, delay, setTimer, clearTimer });
    this.runtime = runtime ?? new XMLRuntimeClient(platform);
    this.states = new Map(); this.listeners = new Set(); this.snapshot = null; this.nextRequest = 0;
  }
  getSnapshot = () => this.snapshot;
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  publish(state = this.active) {
    if (this.disposed || state !== this.active) return;
    this.snapshot = state ? { id: state.id, sessionId: state.sessionId, mode: state.mode, phase: state.phase,
      connected: state.connected, choosing: state.choosing, issues: state.issues, error: state.error,
      warning: state.warning, restoreError: state.restoreError, ruleName: state.ruleName,
      resourcePaths: state.resourcePaths, outsideDirectory: state.outsideDirectory } : null;
    this.listeners.forEach(listener => listener());
  }
  connect = () => {
    if (this.disposed || this.connected) return;
    this.connected = true;
    this.removeSession = this.session.subscribe(this.reconcile);
    this.removeSplit = this.split.subscribe(this.reconcile);
    this.languageListener = this.monaco.editor.onDidChangeModelLanguage?.(this.reconcile);
    this.disposeListener = this.monaco.editor.onWillDisposeModel?.(model => this.releaseState(this.states.get(model)));
    this.reconcile();
  };
  owns(state) {
    return !!state && !this.disposed && !this.session.disposed && !state.released
      && this.states.get(state.model) === state && this.session.entries.get(state.documentId) === state.entry
      && state.entry.buffer === state.model && !state.model.isDisposed?.() && state.model.getLanguageId() === 'xml';
  }
  current(state, ticket, version) {
    return this.owns(state) && this.active === state && !this.getBlocked()
      && state.ticket === ticket && state.model.getVersionId() === version
      && this.split.primaryEditor.current?.getModel() === state.model;
  }
  clearMarkers(state) {
    if (state && !state.model.isDisposed?.()) this.monaco.editor.setModelMarkers(state.model, XML_MARKER_OWNER, []);
  }
  invalidate(state) {
    if (!state) return;
    state.ticket++;
    if (state.timer !== null) this.clearTimer(state.timer);
    state.timer = null; this.clearMarkers(state);
    if (state.sessionId) {
      state.stopping = this.runtime.cancel(state.sessionId);
      state.stopping.catch(error => { if (this.owns(state)) { state.error = error; this.publish(state); } });
    }
  }
  reconcile = () => {
    if (this.disposed) return;
    for (const state of this.states.values()) if (!this.owns(state)) this.releaseState(state);
    const documentId = this.session.activeId, entry = this.session.entries.get(documentId), model = entry?.buffer;
    const usable = !this.session.disposed && !this.session.restoring && !this.getBlocked()
      && model && !model.isDisposed?.() && model.getLanguageId() === 'xml'
      && this.split.primaryEditor.current?.getModel() === model;
    let next = usable ? this.states.get(model) : null;
    if (usable && !next) {
      next = { id: model.uri.toString(), documentId, entry, model, mode: 'syntax', phase: 'idle', ticket: 0,
        sessionId: null, connected: false, choosing: false, issues: [], error: null, warning: null,
        restoreError: null, ruleName: null, resourcePaths: [], outsideDirectory: false, timer: null };
      this.states.set(model, next);
      next.subscription = model.onDidChangeContent(() => this.schedule(next));
    }
    if (this.active === next) return;
    this.invalidate(this.active); this.active = next;
    if (next) {
      if (!next.connected) this.initialize(next);
      else this.schedule(next);
    }
    this.publish();
  };
  applyContext(state, context) {
    state.sessionId = context.sessionId; state.connected = true; state.mode = context.mode;
    state.ruleName = context.ruleName; state.restoreError = context.restoreError;
    state.warning = context.warning;
  }
  async initialize(state) {
    if (!this.owns(state) || state.initializing) return;
    if (typeof this.platform.getXMLContext !== 'function') {
      state.phase = 'unavailable'; state.error = { code: 'unavailable' }; this.publish(state); return;
    }
    const ticket = state.ticket, version = state.model.getVersionId();
    state.initializing = true;
    try {
      const value = await this.platform.getXMLContext({ modelId: state.id });
      const context = acceptXMLContext(value, state.id);
      // Even a stale context owns native resources, and must be released later.
      state.sessionId = context.sessionId;
      if (!this.owns(state)) { await this.runtime.release(context.sessionId); return; }
      if (!this.current(state, ticket, version)) return;
      this.applyContext(state, context); state.error = null; this.schedule(state);
    } catch (error) {
      if (this.current(state, ticket, version)) { state.error = error; state.phase = 'unavailable'; this.publish(state); }
    } finally {
      state.initializing = false;
      if (this.owns(state) && this.active === state && !this.getBlocked() && !state.connected && ticket !== state.ticket) this.initialize(state);
    }
  }
  schedule(state = this.active) {
    if (!this.owns(state)) return;
    this.invalidate(state); state.phase = 'stale'; state.issues = []; state.error = null;
    this.publish(state);
    if (this.active !== state || state.choosing || this.getBlocked()) return;
    if (!state.connected) { this.initialize(state); return; }
    state.timer = this.setTimer(() => { state.timer = null; this.validateState(state); }, this.delay);
  }
  validate = () => this.validateState(this.active);
  async validateState(state) {
    if (!this.owns(state) || this.active !== state || state.choosing || !state.connected || this.getBlocked()) return false;
    this.invalidate(state);
    const ticket = state.ticket, version = state.model.getVersionId();
    state.issues = []; state.error = null; state.resourcePaths = []; state.outsideDirectory = false;
    try {
      await state.stopping;
      if (!this.current(state, ticket, version)) return false;
      if (state.restoreError && ['xsd', 'dtd'].includes(state.mode)) throw { code: state.restoreError };
      const text = state.model.getValue();
      if (text.length > MAX_XML_BYTES || new TextEncoder().encode(text).length > MAX_XML_BYTES) throw { code: 'too_large' };
      state.phase = 'checking'; this.publish(state);
      const run = this.runtime.start({ sessionId: state.sessionId, requestId: String(++this.nextRequest), mode: state.mode, text });
      const result = await run.done;
      if (!this.current(state, ticket, version)) return false;
      state.issues = result.issues; state.error = result.errorCode ? { code: result.errorCode } : null;
      state.resourcePaths = localUnreadableResources(result.unreadableResources).map(resource => resource.url);
      state.outsideDirectory = result.unreadableResources.some(resource => resource.code === 'unauthorized');
      state.phase = result.unreadableResources.length ? 'resource_failed' : result.valid ? 'valid' : 'invalid';
      this.installMarkers(state); this.publish(state); return result.valid;
    } catch (error) {
      if (this.current(state, ticket, version)) { state.error = error; state.phase = 'invalid'; this.publish(state); }
      return false;
    }
  }
  installMarkers(state) {
    const model = state.model;
    this.monaco.editor.setModelMarkers(model, XML_MARKER_OWNER, state.issues.filter(issue => issue.isDocument).map(issue => {
      const line = Math.max(1, Math.min(issue.line || 1, model.getLineCount()));
      const column = Math.max(1, Math.min(issue.column || 1, model.getLineMaxColumn(line)));
      return { severity: this.monaco.MarkerSeverity.Error, message: issue.message, source: 'XML',
        startLineNumber: line, endLineNumber: line, startColumn: column,
        endColumn: Math.min(column + 1, model.getLineMaxColumn(line)) };
    }));
  }
  setMode = mode => {
    const state = this.active;
    if (!this.owns(state) || this.getBlocked() || state.choosing || !XML_MODES.includes(mode)
      || (['xsd', 'dtd'].includes(mode) && !state.ruleName)) return false;
    state.mode = mode; this.schedule(state); return true;
  };
  /** A native rule or folder choice: `run({ sessionId, locale, mode })` resolves to
   * { cancelled, context, warning }. The native side creates any file grant. */
  choose = run => this.changeRule(state => run({ sessionId: state.sessionId, locale: getLocale(), mode: state.mode }), true);
  clearRule = () => this.changeRule(state => this.platform.clearXMLRule({ sessionId: state.sessionId }), false);
  async changeRule(request, selection) {
    const state = this.active;
    if (!this.owns(state) || this.getBlocked() || !state.connected || state.choosing) return false;
    this.invalidate(state);
    const ticket = state.ticket, version = state.model.getVersionId();
    state.choosing = true; state.error = null; if (state.phase === 'checking') state.phase = 'stale'; this.publish(state);
    try {
      await state.stopping;
      if (!this.current(state, ticket, version)) return false;
      const reply = await request(state);
      if (!this.current(state, ticket, version)) return false;
      const context = acceptXMLContext(selection ? reply?.context : reply, state.id);
      if (context.sessionId !== state.sessionId || (selection && (typeof reply.cancelled !== 'boolean'
        || !(reply.warning === null || typeof reply.warning?.code === 'string')))) throw { code: 'worker_protocol' };
      // Clear and selection are published only after their native persistence reply.
      this.applyContext(state, context); state.warning = reply.warning ?? context.warning;
      return !selection || !reply.cancelled;
    } catch (error) { if (this.current(state, ticket, version)) { state.error = error; state.phase = 'invalid'; this.publish(state); } return false; }
    finally {
      state.choosing = false;
      if (state.ticket !== ticket) state.connected = false;
      if (this.owns(state) && this.active === state && !this.getBlocked()) {
        // A picker can outlive a text edit. Refresh on a new ticket instead of
        // applying its old context to the changed document.
        if (state.ticket !== ticket) this.initialize(state);
        else if (!state.error) this.schedule(state);
        this.publish(state);
      }
    }
  }
  reveal = issue => {
    const state = this.active, editor = this.split.primaryEditor.current;
    if (!this.owns(state) || this.getBlocked() || !issue?.isDocument || !state.issues.includes(issue)
      || editor?.getModel() !== state.model) return false;
    const position = state.model.validatePosition({ lineNumber: issue.line || 1, column: issue.column || 1 });
    editor.setPosition(position); editor.revealLineInCenter(position.lineNumber); editor.focus(); return true;
  };
  releaseState(state) {
    if (!state || state.released) return;
    this.invalidate(state); state.released = true; state.subscription?.dispose(); this.states.delete(state.model);
    if (state === this.active) { this.active = null; this.publish(); }
    if (state.sessionId) this.runtime.release(state.sessionId).catch(() => {});
  }
  dispose = () => {
    if (this.disposed) return;
    for (const state of [...this.states.values()]) this.releaseState(state);
    this.disposed = true; this.removeSession?.(); this.removeSplit?.(); this.languageListener?.dispose();
    this.disposeListener?.dispose(); this.listeners.clear(); this.snapshot = null;
  };
}
