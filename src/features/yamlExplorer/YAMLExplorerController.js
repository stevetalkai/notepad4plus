import { parseYAMLDocuments, findYAMLNodeAtOffset, findNodeByPathOrAncestor } from './core/document.js';
import { yamlContextMenuCopyText, YAMLContextMenuAction } from './core/contextMenu.js';
import { jsonModelLength, revealJSONNode, revealJSONRange } from '../jsonExplorer/jsonExplorerReveal.js';
import { JSONSearchController, initialJSONSearchState } from '../jsonExplorer/JSONSearchController.js';

export const YAML_EXPLORER_MAX_TEXT_LENGTH = 2 * 1024 * 1024, YAML_EXPLORER_MAX_LINE_COUNT = 50000;
const initial = () => ({ status: 'idle', documentId: null, format: 'yaml', documents: [], document: null, documentIndex: 0,
  error: null, selectedId: null, copiedAction: null, copyError: null, search: initialJSONSearchState() });

export class YAMLExplorerController {
  constructor({ session, split, platform = session.platform, enabled = false, parse = parseYAMLDocuments,
    setTimer = (callback, delay) => globalThis.setTimeout(callback, delay), clearTimer = id => globalThis.clearTimeout(id) }) {
    Object.assign(this, { session, split: split.controller ?? split, platform, enabled, parse, setTimer, clearTimer });
    this.snapshot = initial();
    this.listeners = new Set(); this.ticket = this.copyTicket = 0;
    this.parseTimer = this.copyTimer = null; this.search = new JSONSearchController(this);
  }
  getSnapshot = () => this.snapshot;
  subscribe = callback => { this.listeners.add(callback); return () => this.listeners.delete(callback); };
  publish = patch => {
    if (this.disposed || Object.keys(patch).every(key => Object.is(patch[key], this.snapshot[key]))) return;
    this.snapshot = { ...this.snapshot, ...patch }; this.listeners.forEach(callback => callback());
  };
  connect = () => {
    if (this.connected || this.disposed) return;
    this.connected = true; this.removeSession = this.session.subscribe(this.reconcile);
    this.removeSplit = this.split.subscribe(this.reconcile); this.reconcile();
  };
  setEnabled = value => { if (this.enabled !== !!value) { this.enabled = !!value; this.reconcile(); } };
  resetSearch = reset => this.search.invalidate(reset);
  beginSearch = () => this.search.begin();
  setSearchQuery = query => this.search.setQuery(query);
  setSearchScope = scope => this.search.setScope(scope);
  closeSearch = () => this.search.close();
  selectSearchResult = target => this.search.selectResult(target);
  navigateToPathSegment = target => this.search.navigate(target);
  context = () => {
    const documentId = this.session.activeId, entry = this.session.entries.get(documentId), model = entry?.buffer;
    if (!this.enabled || this.disposed || this.session.disposed || this.session.restoring || !model || model.isDisposed?.()) return null;
    if (!/\.ya?ml$/iu.test(entry.metadata.name) && (model.requestedLanguage ?? model.getLanguageId?.()) !== 'yaml') return null;
    return { documentId, entry, model, version: model.getAlternativeVersionId(),
      large: !!model.performanceLarge || jsonModelLength(model) > YAML_EXPLORER_MAX_TEXT_LENGTH || model.getLineCount() > YAML_EXPLORER_MAX_LINE_COUNT };
  };
  valid = context => !!context && !this.disposed && this.enabled && !this.session.disposed && !this.session.restoring
    && this.session.activeId === context.documentId && this.session.entries.get(context.documentId) === context.entry
    && context.entry.buffer === context.model && !context.model.isDisposed?.() && context.model.getAlternativeVersionId() === context.version;
  validParsed = () => this.valid(this.parsedContext) && this.snapshot.status === 'ready';
  attachEditor = () => {
    const editor = this.split.primaryEditor.current;
    if (this.editor === editor) return false;
    this.cursorListener?.dispose(); this.modelListener?.dispose(); this.editor = editor;
    this.cursorListener = editor?.onDidChangeCursorSelection?.(this.editorSelection);
    this.modelListener = editor?.onDidChangeModel?.(this.editorSelection); return true;
  };
  reconcile = () => {
    if (this.disposed) return;
    const editorChanged = this.attachEditor(), context = this.context(), previous = this.lastContext;
    if (!context) {
      if (previous || this.snapshot.status !== 'idle') {
        this.cancelParse(); this.resetSearch(true); this.lastContext = this.parsedContext = null; this.selectedPath = null;
        this.copyTicket++; this.publish(initial());
      }
      return;
    }
    if (previous && previous.entry === context.entry && previous.model === context.model
      && previous.version === context.version && previous.large === context.large) { if (editorChanged) this.editorSelection(); return; }
    const switched = !previous || previous.entry !== context.entry || previous.model !== context.model;
    this.lastContext = context; this.cancelParse(); this.copyTicket++; this.resetSearch(switched);
    if (switched) { this.selectedPath = null; this.publish({ ...initial(), status: 'loading', documentId: context.documentId }); }
    if (context.large) {
      this.parsedContext = null; this.publish({ ...initial(), status: 'large', documentId: context.documentId });
    } else if (switched) void this.refresh(context);
    else {
      this.publish({ status: 'loading', copiedAction: null });
      this.parseTimer = this.setTimer(() => { this.parseTimer = null; void this.refresh(context); }, 180);
    }
  };
  cancelParse = () => { this.ticket++; if (this.parseTimer !== null) this.clearTimer(this.parseTimer); this.parseTimer = null; };
  refresh = async (context = this.context()) => {
    if (!this.valid(context) || context.large) return null;
    const ticket = ++this.ticket, sameModel = this.parsedContext?.model === context.model;
    try {
      const result = await this.parse(context.model.getValue());
      if (ticket !== this.ticket || !this.valid(context)) return null;
      this.parsedContext = context;
      if (!result.ok) {
        this.resetSearch(true); this.selectedPath = null;
        this.publish({ ...initial(), status: 'error', documentId: context.documentId, error: result.error }); return result;
      }
      const editor = this.split.primaryEditor.current, position = editor?.getModel() === context.model ? editor.getPosition?.() : null;
      const cursorDocument = position ? findYAMLNodeAtOffset(result.documents, context.model.getOffsetAt(position)).document : null;
      const documentIndex = sameModel ? Math.max(0, Math.min(result.documents.length - 1, this.snapshot.documentIndex)) : cursorDocument?.documentIndex ?? 0;
      const document = result.documents[documentIndex], selected = sameModel && this.selectedPath
        ? findNodeByPathOrAncestor(document, this.selectedPath) : document.root;
      this.selectedPath = selected.path;
      this.publish({ status: 'ready', documentId: context.documentId, documents: result.documents, document, documentIndex,
        error: null, selectedId: selected.id, copiedAction: null }); this.search.reconcile(); return result;
    } catch (error) {
      if (ticket === this.ticket && this.valid(context)) {
        this.parsedContext = context; this.resetSearch(true); this.selectedPath = null;
        this.publish({ ...initial(), status: 'error', documentId: context.documentId,
          error: { message: error?.message ?? String(error), offset: 0, length: 1 } });
      }
      return null;
    }
  };
  editorSelection = () => {
    if (!this.validParsed()) return;
    const context = this.parsedContext, editor = this.split.primaryEditor.current, position = editor?.getPosition?.();
    if (!position || editor.getModel() !== context.model) return;
    const { document, node } = findYAMLNodeAtOffset(this.snapshot.documents, context.model.getOffsetAt(position));
    if (!node || (this.snapshot.document === document && this.snapshot.selectedId === node.id)) return;
    if (this.snapshot.document !== document) this.resetSearch(true);
    this.selectedPath = node.path; this.publish({ document, documentIndex: document.documentIndex, selectedId: node.id }); this.search.reconcile();
  };
  node = target => {
    if (!this.validParsed()) return null;
    const id = typeof target === 'string' ? target : target?.id ?? this.snapshot.selectedId, node = this.snapshot.document.nodesById.get(id);
    return target && typeof target !== 'string' && target !== node ? null : node;
  };
  selectNode = (target, { reveal = true, focus = false } = {}) => {
    const node = this.node(target); if (!node) return false;
    this.selectedPath = node.path; this.publish({ selectedId: node.id }); this.search.reconcile();
    if (!reveal) return true;
    const context = this.parsedContext, editor = this.split.primaryEditor.current, document = this.snapshot.document;
    return revealJSONNode(editor, context.model, node, focus,
      () => this.valid(context) && this.snapshot.document === document && this.split.primaryEditor.current === editor);
  };
  selectDocument = (rawIndex, options = {}) => {
    if (!this.validParsed()) return false;
    const index = Math.max(0, Math.min(this.snapshot.documents.length - 1, Number(rawIndex) || 0)), document = this.snapshot.documents[index];
    if (!document) return false;
    this.resetSearch(true); this.selectedPath = []; this.copyTicket++;
    this.publish({ document, documentIndex: index, selectedId: document.root.id, copiedAction: null });
    return this.selectNode(document.root, options);
  };
  openInEditor = target => this.selectNode(target, { focus: true });
  revealError = () => {
    const context = this.parsedContext, error = this.snapshot.error, editor = this.split.primaryEditor.current;
    return !!error && this.valid(context) && revealJSONRange(editor, context.model, error.offset, error.offset + error.length,
      true, () => this.valid(context) && this.split.primaryEditor.current === editor);
  };
  copy = async (action, target) => {
    const node = this.node(target), context = this.parsedContext, document = this.snapshot.document;
    const text = yamlContextMenuCopyText(action, node, document); if (!node || text === null) return false;
    const ticket = ++this.copyTicket; this.publish({ copyError: null });
    try {
      await this.platform.writeClipboardText({ text, columnBlockLineCount: null });
      if (ticket !== this.copyTicket || !this.valid(context) || this.snapshot.document !== document) return true;
      this.publish({ copiedAction: action }); this.clearTimer(this.copyTimer);
      this.copyTimer = this.setTimer(() => { if (ticket === this.copyTicket) this.publish({ copiedAction: null }); }, 1200); return true;
    } catch (error) {
      if (ticket === this.copyTicket && this.valid(context) && this.snapshot.document === document) this.publish({ copyError: error }); return false;
    }
  };
  performContextAction = (nodeId, action) => action === YAMLContextMenuAction.openInEditor ? this.openInEditor(nodeId) : this.copy(action, nodeId);
  fail = error => { if (!this.disposed && this.enabled) this.publish({ copyError: error }); };
  dispose = () => {
    if (this.disposed) return;
    this.cancelParse(); this.resetSearch(true); this.copyTicket++; this.clearTimer(this.copyTimer);
    this.removeSession?.(); this.removeSplit?.(); this.cursorListener?.dispose(); this.modelListener?.dispose(); this.disposed = true; this.listeners.clear();
  };
}
