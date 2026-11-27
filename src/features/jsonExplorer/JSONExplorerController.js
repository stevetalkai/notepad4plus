import { parseJSONDocument, resolveJSONDocumentFormat, findNodeAtOffset, findNodeByPathOrAncestor } from './core/document.js';
import { jsonContextMenuCopyText, JSONContextMenuAction } from './core/contextMenu.js';
import { jsonModelLength, revealJSONNode, revealJSONRange } from './jsonExplorerReveal.js';
import { JSONSearchController, initialJSONSearchState } from './JSONSearchController.js';
import { JSONRelatedValuesController } from './JSONRelatedValuesController.js';

export const JSON_EXPLORER_MAX_TEXT_LENGTH = 2 * 1024 * 1024;
export const JSON_EXPLORER_MAX_LINE_COUNT = 50000;
const initial = () => ({ status: 'idle', documentId: null, format: 'json', document: null,
  error: null, selectedId: null, copiedAction: null, copyError: null });
const version = model => model.getAlternativeVersionId();

export class JSONExplorerController {
  constructor({ session, split, platform = session.platform, enabled = false, parse = parseJSONDocument,
    searchNodes, inspectRelated,
    setTimer = (callback, delay) => globalThis.setTimeout(callback, delay), clearTimer = id => globalThis.clearTimeout(id) }) {
    Object.assign(this, { session, split: split.controller ?? split, platform, enabled, parse, setTimer, clearTimer });
    this.snapshot = { ...initial(), search: initialJSONSearchState(), relatedValues: null, relatedBusy: false };
    this.listeners = new Set(); this.ticket = 0; this.copyTicket = 0; this.accessEpoch = 0;
    this.parseTimer = this.copyTimer = null;
    this.search = new JSONSearchController(this, searchNodes);
    this.related = new JSONRelatedValuesController(this, inspectRelated);
  }
  getSnapshot = () => this.snapshot;
  subscribe = callback => { this.listeners.add(callback); return () => this.listeners.delete(callback); };
  publish = patch => {
    if (this.disposed || Object.keys(patch).every(key => Object.is(this.snapshot[key], patch[key]))) return;
    this.snapshot = { ...this.snapshot, ...patch }; this.listeners.forEach(callback => callback());
  };
  connect = () => {
    if (this.connected || this.disposed) return;
    this.connected = true;
    this.removeSession = this.session.subscribe(this.reconcile);
    this.removeSplit = this.split.subscribe(this.reconcile);
    this.reconcile();
  };
  setEnabled = enabled => {
    if (this.enabled === !!enabled) return;
    this.enabled = !!enabled; this.reconcile();
  };
  invalidateAdvanced = reset => {
    this.accessEpoch++; this.search.invalidate(reset); this.related.invalidate();
  };
  reconcileAdvanced = () => { this.search.reconcile(); this.related.reconcile(); };
  beginSearch = () => this.search.begin();
  setSearchQuery = query => this.search.setQuery(query);
  setSearchScope = scope => this.search.setScope(scope);
  closeSearch = () => this.search.close();
  selectSearchResult = target => this.search.selectResult(target);
  navigateToPathSegment = target => this.search.navigate(target);

  copyRelatedValues = () => this.related.copy();
  context = () => {
    const documentId = this.session.activeId, entry = this.session.entries.get(documentId), model = entry?.buffer;
    if (!this.enabled || this.disposed || this.session.disposed || this.session.restoring || !model || model.isDisposed?.()) return null;
    const language = model.requestedLanguage ?? model.getLanguageId?.();
    if (!/\.json[5c]?$/iu.test(entry.metadata.name) && !['json', 'json5'].includes(language)) return null;
    return { documentId, entry, model, format: resolveJSONDocumentFormat(entry.metadata.name, language), version: version(model),
      large: !!model.performanceLarge || jsonModelLength(model) > JSON_EXPLORER_MAX_TEXT_LENGTH
        || model.getLineCount() > JSON_EXPLORER_MAX_LINE_COUNT };
  };
  valid = context => !!context && !this.disposed && this.enabled && !this.session.disposed && !this.session.restoring
    && this.session.activeId === context.documentId && this.session.entries.get(context.documentId) === context.entry
    && context.entry.buffer === context.model && !context.model.isDisposed?.() && version(context.model) === context.version;
  validParsed = () => this.valid(this.parsedContext) && this.snapshot.status === 'ready';
  attachEditor = () => {
    const editor = this.split.primaryEditor.current;
    if (editor === this.editor) return false;
    this.cursorListener?.dispose(); this.editorModelListener?.dispose(); this.editor = editor;
    this.cursorListener = editor?.onDidChangeCursorSelection?.(this.editorSelection);
    this.editorModelListener = editor?.onDidChangeModel?.(this.editorSelection);
    return true;
  };
  reconcile = () => {
    if (this.disposed) return;
    const editorChanged = this.attachEditor();
    const context = this.context(), previous = this.lastContext;
    if (!context) {
      if (previous || this.snapshot.status !== 'idle') {
        this.invalidateAdvanced(true);
        this.cancelParse(); this.lastContext = this.parsedContext = null; this.selectedPath = null;
        this.copyTicket++; this.publish(initial());
      }
      return;
    }
    if (previous && context.entry === previous.entry && context.model === previous.model
      && context.version === previous.version && context.format === previous.format && context.large === previous.large) {
      if (editorChanged) this.editorSelection();
      return;
    }
    const switched = !previous || context.entry !== previous.entry || context.model !== previous.model || context.format !== previous.format;
    this.invalidateAdvanced(switched);
    this.lastContext = context; this.cancelParse(); this.copyTicket++;
    if (switched) { this.selectedPath = null; this.publish({ ...initial(), status: 'loading', documentId: context.documentId, format: context.format }); }
    if (context.large) {
      this.parsedContext = null;
      this.publish({ status: 'large', documentId: context.documentId, format: context.format, document: null, error: null, selectedId: null });
    } else if (switched) void this.refresh(context);
    else {
      this.publish({ status: 'loading', copiedAction: null });
      this.parseTimer = this.setTimer(() => { this.parseTimer = null; void this.refresh(context); }, 180);
    }
  };
  cancelParse = () => { this.ticket++; if (this.parseTimer !== null) this.clearTimer(this.parseTimer); this.parseTimer = null; };
  refresh = async (context = this.context()) => {
    if (!this.valid(context) || context.large) return null;
    const ticket = ++this.ticket;
    try {
      const result = await this.parse(context.model.getValue(), context.format);
      if (ticket !== this.ticket || !this.valid(context)) return null;
      this.parsedContext = context;
      if (!result.ok) {
        this.publish({ status: 'error', document: null, error: result.error, selectedId: null, copiedAction: null }); return result;
      }
      const selected = this.selectedPath ? findNodeByPathOrAncestor(result.document, this.selectedPath) : result.document.root;
      this.selectedPath = selected.path;
      this.publish({ status: 'ready', documentId: context.documentId, format: context.format, document: result.document,
        error: null, selectedId: selected.id, copiedAction: null }); this.reconcileAdvanced(); return result;
    } catch (error) {
      if (ticket === this.ticket && this.valid(context)) this.publish({ status: 'error', document: null, selectedId: null,
        error: { message: error?.message ?? String(error), offset: 0, length: 1 } });
      return null;
    }
  };
  editorSelection = () => {
    if (!this.validParsed()) return;
    const model = this.parsedContext.model, editor = this.split.primaryEditor.current;
    const position = editor?.getPosition?.();
    if (!position || editor.getModel() !== model) return;
    const node = findNodeAtOffset(this.snapshot.document, model.getOffsetAt(position));
    if (node && node.id !== this.snapshot.selectedId) {
      this.selectedPath = node.path; this.publish({ selectedId: node.id }); this.reconcileAdvanced();
    }
  };
  node = target => {
    if (!this.validParsed()) return null;
    const document = this.snapshot.document, id = typeof target === 'string' ? target : target?.id ?? this.snapshot.selectedId;
    const node = document.nodesById.get(id);
    return target && typeof target !== 'string' && target !== node ? null : node;
  };
  selectNode = (target, { focus = false, reveal = true } = {}) => {
    const node = this.node(target); if (!node) return false;
    this.selectedPath = node.path; this.publish({ selectedId: node.id }); this.reconcileAdvanced();
    if (!reveal) return true;
    const context = this.parsedContext, editor = this.split.primaryEditor.current;
    return revealJSONNode(editor, context.model, node, focus,
      () => this.valid(context) && this.split.primaryEditor.current === editor);
  };
  openInEditor = target => this.selectNode(target, { focus: true });
  revealError = () => {
    const context = this.parsedContext, error = this.snapshot.error;
    if (!error || !this.valid(context)) return false;
    const editor = this.split.primaryEditor.current;
    return revealJSONRange(editor, context.model, error.offset, error.offset + error.length,
      true, () => this.valid(context) && this.split.primaryEditor.current === editor);
  };
  copy = async (action, target) => {
    const node = this.node(target), context = this.parsedContext;
    const text = jsonContextMenuCopyText(action, node, this.snapshot.document);
    if (text === null || !node) return false;
    return this.writeCopiedText(action, text, context);
  };
  writeCopiedText = async (action, text, context, isCurrent = () => this.valid(context)) => {
    if (!isCurrent()) return false;
    const ticket = ++this.copyTicket;
    this.publish({ copyError: null });
    try {
      await this.platform.writeClipboardText({ text, columnBlockLineCount: null });
      if (ticket !== this.copyTicket || !isCurrent()) return true;
      this.publish({ copiedAction: action });
      this.clearTimer(this.copyTimer);
      this.copyTimer = this.setTimer(() => {
        if (ticket === this.copyTicket) this.publish({ copiedAction: null });
      }, 1200);
      return true;
    } catch (error) { if (ticket === this.copyTicket && isCurrent()) this.publish({ copyError: error }); return false; }
  };
  performContextAction = (nodeId, action) => action === JSONContextMenuAction.openInEditor
    ? this.openInEditor(nodeId) : this.copy(action, nodeId);
  fail = error => { if (!this.disposed && this.enabled) this.publish({ copyError: error }); };
  dispose = () => {
    if (this.disposed) return;
    this.invalidateAdvanced(true);
    this.cancelParse(); this.copyTicket++; this.clearTimer(this.copyTimer);
    this.removeSession?.(); this.removeSplit?.(); this.cursorListener?.dispose(); this.editorModelListener?.dispose();
    this.disposed = true; this.listeners.clear();
  };
}
