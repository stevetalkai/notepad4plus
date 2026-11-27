import { captureMarkdownTarget, markdownTargetCurrent, markdownSelectionOptions, positionMarkdownContext,
  markdownActionLayout, emptySelection } from './markdownEditingContext.js';
import { loadMarkdownEditingRuntime } from './markdownEditingRuntime.js';
import { t } from '../../i18n/zh-Hans.js';

const initial = () => ({ menu: null, quickAction: null, selectionMenu: null, linkDialog: null, tableDialog: null, error: null });
const externalAction = id => id.startsWith('image.') || id === 'ai.humanize' || id === 'document.exportDocx';
const sameTarget = (left, right) => left && right && left.entry === right.entry && left.editor === right.editor
  && left.model === right.model && left.version === right.version && left.path === right.path;
const sameOverlay = (left, right) => left === right || (!!left && !!right && sameTarget(left.target, right.target)
  && left.target.selectionSignature === right.target.selectionSignature && left.id === right.id && left.kind === right.kind
  && left.line === right.line && left.column === right.column && left.top === right.top && left.left === right.left
  && left.marker === right.marker && (left.actions ?? []).length === (right.actions ?? []).length
  && (left.actions ?? []).every((action, index) => action.id === right.actions[index].id && action.checked === right.actions[index].checked));

export class MarkdownEditingController {
  constructor({ session, split, getBlocked = () => false, onEdited, onInspect,
    getExternalActions = () => ({}), loadRuntime = loadMarkdownEditingRuntime }) {
    Object.assign(this, { session, split: split.controller ?? split, getBlocked, onEdited, onInspect, getExternalActions, loadRuntime });
    this.snapshot = initial(); this.listeners = new Set(); this.ticket = 0; this.dialogSequence = 0; this.decorations = [];
  }
  getSnapshot = () => this.snapshot;
  subscribe = callback => { this.listeners.add(callback); return () => this.listeners.delete(callback); };
  publish = patch => {
    if (this.disposed || Object.keys(patch).every(key => Object.is(this.snapshot[key], patch[key]))) return;
    this.snapshot = { ...this.snapshot, ...patch }; this.listeners.forEach(callback => callback());
  };
  connect = () => {
    if (this.connected || this.disposed) return;
    this.connected = true; this.removeSession = this.session.subscribe(this.reconcile); this.removeSplit = this.split.subscribe(this.reconcile);
    this.reconcile();
  };
  current = (target, selection = false) => !this.disposed && markdownTargetCurrent(target, this.session, this.split, { selection });
  target = () => this.disposed ? null : captureMarkdownTarget(this.session, this.split);
  allowAction = action => externalAction(action.id) ? typeof this.getExternalActions()[action.id] === 'function'
    : action.id !== 'document.inspect' || typeof this.onInspect === 'function';
  // An extension's handler may carry a `badge` shown before the action's label.
  actionBadge = id => externalAction(id) ? this.getExternalActions()[id]?.badge : undefined;
  setOverlay = (key, value) => { if (!sameOverlay(this.snapshot[key], value)) this.publish({ [key]: value }); };
  closeMenu = () => this.publish({ menu: null });
  clearOverlays = () => this.publish({ menu: null, quickAction: null, selectionMenu: null });
  clearDecorations = () => { this.decorations = this.editor?.deltaDecorations?.(this.decorations, []) ?? []; };
  attachEditor = () => {
    const editor = this.split.primaryEditor.current;
    if (editor === this.editor) return;
    this.clearDecorations(); this.removeEditor?.(); this.editor = editor;
    const disposables = ['onDidChangeModel', 'onDidFocusEditorText'].map(name => editor?.[name]?.(this.reconcile));
    for (const name of ['onDidChangeCursorSelection', 'onDidScrollChange', 'onDidLayoutChange']) disposables.push(editor?.[name]?.(this.refreshActions));
    const node = editor?.getDomNode?.();
    const contextMenu = event => {
      const hit = editor.getTargetAtClientPoint?.(event.clientX, event.clientY);
      // Monaco CONTENT_TEXT/CONTENT_EMPTY. Annotation gutters keep their existing menu.
      if (![6, 7].includes(hit?.type) || !hit.position) return;
      if (this.showContextMenu({ clientX: event.clientX, clientY: event.clientY,
        line: hit.position.lineNumber, column: hit.position.column })) {
        event.preventDefault(); event.stopImmediatePropagation();
      }
    };
    node?.addEventListener('contextmenu', contextMenu, true);
    this.removeEditor = () => { disposables.forEach(item => item?.dispose()); node?.removeEventListener('contextmenu', contextMenu, true); };
  };
  reconcile = () => {
    if (this.disposed) return;
    this.attachEditor();
    const target = this.target();
    if (!target) {
      if (this.context) { this.ticket++; this.modelListener?.dispose(); this.context = this.parsedTarget = null; this.clearDecorations(); this.publish(initial()); }
      return;
    }
    if (sameTarget(target, this.context)) {
      if (this.getBlocked()) this.clearOverlays(); else this.refreshActions();
      return;
    }
    const switched = this.context?.model !== target.model || this.context?.entry !== target.entry;
    this.context = target; this.parsedTarget = null; this.ticket++; this.clearOverlays(); this.clearDecorations();
    if (switched) {
      this.modelListener?.dispose(); this.modelListener = target.model.onDidChangeContent?.(this.reconcile);
      this.publish({ linkDialog: null, tableDialog: null, error: null });
    }
    const ticket = this.ticket;
    this.runtimePromise ??= Promise.resolve().then(() => this.loadRuntime());
    void this.runtimePromise.then(runtime => {
      if (ticket !== this.ticket || !this.current(target)) return;
      this.runtime = runtime; this.blocks = runtime.buildMarkdownIndex(target.source).blocks;
      this.parsedTarget = target; this.updateDecorations(); this.refreshActions();
    }).catch(() => { if (ticket === this.ticket && this.current(target)) this.publish({ error: { localizationKey: 'app.markdown_editing_error' } }); });
  };
  updateDecorations = () => {
    if (!this.current(this.parsedTarget) || !this.editor?.deltaDecorations) return;
    const decorations = this.blocks.map(block => ({ block, marker: this.runtime.markdownMarkerForBlock(block) }))
      .filter(({ block, marker }) => marker && block.startLine <= this.parsedTarget.model.getLineCount())
      .map(({ block, marker }) => ({ range: { startLineNumber: block.startLine, startColumn: 1, endLineNumber: block.startLine, endColumn: 1 },
        options: { isWholeLine: false, stickiness: 1, after: { content: marker, inlineClassName: 'markdown-block-inline-marker' },
          hoverMessage: { value: `Markdown ${marker}` } } }));
    this.decorations = this.editor.deltaDecorations(this.decorations, decorations);
  };
  refreshActions = () => {
    const target = this.target(), editor = target?.editor;
    if (!this.runtime || !sameTarget(target, this.parsedTarget) || this.getBlocked() || this.snapshot.menu
      || this.snapshot.linkDialog || this.snapshot.tableDialog || this.split.focusedRole === 'secondary') {
      this.setOverlay('quickAction', null); this.setOverlay('selectionMenu', null); return;
    }
    const position = editor.getPosition?.();
    if (!position || position.lineNumber < 1 || position.lineNumber > target.model.getLineCount()) return;
    const selection = (editor.getSelections?.() ?? [editor.getSelection?.()]).find(range => !emptySelection(range));
    if (selection) {
      const menu = this.runtime.markdownSelectionMenuForSelection({ source: target.source, blocks: this.blocks, selection });
      const layout = menu && markdownActionLayout(editor, { lineNumber: selection.startLineNumber, column: selection.startColumn }, true);
      const actions = menu?.actions.filter(this.allowAction);
      if (layout && actions.length) {
        this.setOverlay('quickAction', null); this.setOverlay('selectionMenu', { ...menu, ...layout, actions, target }); return;
      }
    }
    this.setOverlay('selectionMenu', null);
    const quick = this.runtime.markdownQuickActionForPosition({ source: target.source, blocks: this.blocks,
      line: position.lineNumber, column: position.column, lineText: target.model.getLineContent(position.lineNumber) });
    const layout = quick && markdownActionLayout(editor, { lineNumber: quick.line, column: 1 });
    this.setOverlay('quickAction', quick && layout && this.allowAction(quick) ? { ...quick, ...layout, target } : null);
  };
  showContextMenu = ({ clientX, clientY, line, column = 1 }) => {
    const target = this.target();
    if (!this.runtime || !sameTarget(target, this.parsedTarget) || this.getBlocked() || this.snapshot.linkDialog || this.snapshot.tableDialog
      || !Number.isInteger(line) || line < 1 || line > target.model.getLineCount()) return false;
    const lineText = target.model.getLineContent(line);
    const block = this.runtime.findMarkdownBlockAtLine(this.blocks, line) ?? { id: `md-fallback-${line}`, type: lineText.trim() ? 'paragraph' : 'empty', startLine: line, endLine: line };
    const actions = this.runtime.actionsForMarkdownBlock(block, lineText, { column }).filter(this.allowAction);
    if (!actions.length) return false;
    positionMarkdownContext(target.editor, target.model, line, column);
    target.editor.focus();
    if (!this.current(target) || this.getBlocked()) return false;
    this.publish({ menu: { x: clientX, y: clientY, line, column, block, actions,
      marker: this.runtime.markdownMarkerForBlock(block) || 'MD', target: this.target() }, quickAction: null, selectionMenu: null, error: null });
    return true;
  };
  writable = (target, form = false) => this.current(target, true) && !this.getBlocked()
    && !target.entry.metadata.readOnly && !target.entry.metadata.readOnlyInEditor
    && (form || !target.editor.getRawOptions?.().readOnly);
  failChanged = () => { this.publish({ error: { localizationKey: 'app.markdown_editing_changed' } }); return false; };
  runAction = id => this.run(id, this.snapshot.menu);
  runQuickAction = () => this.run(this.snapshot.quickAction?.id, this.snapshot.quickAction);
  runSelectionAction = id => this.run(id, this.snapshot.selectionMenu);
  run = (id, source) => {
    if (!source || typeof id !== 'string' || !this.current(source.target, true) || this.getBlocked()) return this.failChanged();
    const target = source.target;
    if (!(source.actions ?? [source]).some(action => action.id === id && this.allowAction(action))) return false;
    if (id === 'document.inspect') { this.clearOverlays(); return this.onInspect?.(target) ?? false; }
    if (!this.writable(target)) return this.failChanged();
    const options = markdownSelectionOptions(target.editor, target.model, source.line, source.column);
    const context = { target, block: source.block, ...options };
    if (externalAction(id)) {
      this.clearOverlays(); const callback = this.getExternalActions()[id];
      return callback?.({ ...target, ...options, block: source.block }) ?? false;
    }
    if (id === 'link.insert' || id === 'link.edit') {
      const existing = id === 'link.edit' ? this.runtime.markdownLinkAtColumn(target.model.getLineContent(source.line), source.column) : null;
      if (id === 'link.edit' && !existing) return false;
      this.clearOverlays(); this.publish({ linkDialog: { id: ++this.dialogSequence, actionID: id, context,
        title: existing?.title || options.selectedText.trim() || t('app.markdown_default_link_text'), url: existing?.url || 'https://' }, error: null }); return true;
    }
    if (id === 'table.insert' || id === 'table.resize') {
      const dimensions = id === 'table.resize' ? this.runtime.markdownTableDimensionsForBlock(target.source, source.block) : null;
      this.clearOverlays(); this.publish({ tableDialog: { id: ++this.dialogSequence, actionID: id, context,
        rows: dimensions?.rows || 3, columns: dimensions?.columns || 3, cells: dimensions?.cells || null, alignments: dimensions?.alignments || null }, error: null }); return true;
    }
    return this.apply(id, context);
  };
  apply = (id, context, extra = {}, form = false) => {
    if (!this.writable(context.target, form)) return this.failChanged();
    const { target, block } = context;
    const next = this.runtime.applyMarkdownActionToText(target.source, block, id, { ...context, ...extra });
    if (next !== target.source) {
      target.editor.pushUndoStop();
      const accepted = target.editor.executeEdits('markdownAction', [{ range: target.model.getFullModelRange(), text: next, forceMoveMarkers: true }]);
      target.editor.pushUndoStop();
      if (accepted === false) { this.publish({ error: { localizationKey: 'app.markdown_editing_error' } }); return false; }
      this.onEdited?.(target);
    }
    this.publish({ ...initial() });
    if (this.session.activeId === target.documentId && target.editor.getModel?.() === target.model) target.editor.focus();
    return true;
  };
  submitLink = ({ title, url }) => {
    const dialog = this.snapshot.linkDialog;
    if (!dialog || !title.trim() || !url.trim()) return false;
    return this.apply(dialog.actionID, dialog.context, { linkTitle: title.trim(), linkURL: url.trim() }, true);
  };
  submitTable = ({ rows, columns, cells, alignments }) => {
    const dialog = this.snapshot.tableDialog;
    return dialog ? this.apply(dialog.actionID, dialog.context, { tableRows: rows, tableColumns: columns, tableCells: cells, tableAlignments: alignments }, true) : false;
  };
  closeDialog = () => {
    const target = (this.snapshot.linkDialog ?? this.snapshot.tableDialog)?.context.target;
    this.publish({ linkDialog: null, tableDialog: null, error: null });
    if (this.current(target)) target.editor.focus();
  };
  cancelLink = this.closeDialog;
  cancelTable = this.closeDialog;
  dispose = () => {
    if (this.disposed) return;
    this.ticket++; this.clearDecorations(); this.removeEditor?.(); this.modelListener?.dispose(); this.removeSession?.(); this.removeSplit?.();
    this.disposed = true; this.listeners.clear(); this.snapshot = initial();
  };
}
