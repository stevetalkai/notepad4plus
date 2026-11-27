import { resolveEditorTarget } from './editorTarget.js';
import { EDITOR_ROLES, EDITOR_LAYOUTS, layoutRoles, roleForGroup, groupField, readEditorLayout, writeEditorLayout } from './editorGroups.js';

// Editors own views; DocumentSession owns text, undo history and model disposal.
export class SplitEditors {
  constructor(session) {
    this.session = session;
    this.primaryEditor = { current: null };
    this.secondaryEditor = { current: null };
    this.tertiaryEditor = { current: null };
    this.quaternaryEditor = { current: null };
    this.secondaryId = null;
    this.tertiaryId = null;
    this.quaternaryId = null;
    this.layout = readEditorLayout();
    this.primaryId = session.activeId;
    this.created = false;
    this.focusedRole = 'primary';
    this.focusRequest = 1;
    this.pendingFocus = 'primary';
    this.pendingNavigation = null;
    this.listeners = new Set();
    this.disposed = false;
    this.changing = false;
    this.snapshot = this.makeSnapshot();
  }

  makeSnapshot() {
    return { primaryId: this.session.activeId, secondaryId: this.secondaryId,
      tertiaryId: this.tertiaryId, quaternaryId: this.quaternaryId, layout: this.layout,
      created: this.created, focusedRole: this.focusedRole, focusRequest: this.focusRequest };
  }

  publish() {
    this.updateProtection();
    this.snapshot = this.makeSnapshot();
    this.listeners.forEach((listener) => listener());
  }

  subscribe = (listener) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.snapshot;

  connect = () => {
    if (this.disposed || this.disconnectSession || this.session.disposed) return;
    this.disconnectSession = this.session.subscribe(this.sessionChanged);
    this.disconnectRemoval = this.session.subscribeBeforeRemove(this.beforeRemove);
    this.updateProtection();
    this.sessionChanged();
  };

  disconnect = () => {
    this.disconnectSession?.();
    this.disconnectRemoval?.();
    this.disconnectSession = null;
    this.disconnectRemoval = null;
  };

  sessionChanged = () => {
    if (this.disposed) return;
    const changedPrimary = this.primaryId !== this.session.activeId;
    this.primaryId = this.session.activeId;
    if (this.pendingNavigation && this.pendingNavigation.documentId !== this.primaryId) this.pendingNavigation = null;
    for (const role of EDITOR_ROLES.slice(1)) {
      if (this.documentForRole(role) && !this.session.entries.has(this.documentForRole(role))) this.close(role);
    }
    if (changedPrimary && !this.changing) {
      this.requestFocus('primary');
      this.publish();
    }
  };

  onReady = (role, instance, previousInstance) => {
    const reference = this.reference(role);
    if (!reference || this.disposed || reference.current === instance) return false;
    if (!instance && reference.current !== previousInstance) return false;
    reference.current = instance;
    this.restoreGroupView(role);
    this.publish();
    return true;
  };

  onFocus = (role) => {
    if (this.disposed || this.session.disposed || this.session.restoring) return false;
    const id = this.documentForRole(role);
    const reference = this.reference(role);
    if (!reference || !id || reference.current?.getModel() !== this.session.getBuffer(id)) return false;
    if (this.focusedRole !== role) { this.focusedRole = role; this.publish(); }
    return true;
  };

  reference(role) {
    return EDITOR_ROLES.includes(role) ? this[`${role}Editor`] : null;
  }

  restoreGroupView(role) {
    const view = this.restoredViews?.[role], editor = this.reference(role)?.current;
    if (view && editor?.getModel() === this.session.getBuffer(this.documentForRole(role))) {
      editor.restoreViewState?.(view); delete this.restoredViews[role];
    }
  }

  documentForRole = role => role === 'primary' ? this.session.activeId : this[groupField(role)] ?? null;

  updateProtection() {
    const ids = [...(this.layout === 'single' ? [] : layoutRoles(this.layout).map(this.documentForRole).filter(Boolean)),
      ...(this.externalDocumentIdsProvider?.() ?? [])];
    this.protectedIds = new Set(ids);
    this.session.autoCloseProtectedIds = this.protectedIds;
  }

  setLayout = layout => {
    if (!EDITOR_LAYOUTS.includes(layout) || this.disposed) return false;
    this.layout = layout;
    writeEditorLayout(layout);
    if (!layoutRoles(layout).includes(this.focusedRole)) this.requestFocus('primary');
    this.publish();
    return true;
  };

  openInGroup = (id, group) => {
    const role = roleForGroup(group);
    if (!role || !this.editable(id)) return false;
    if (role === 'primary') { this.session.activate(id); this.focus('primary'); return true; }
    if (this.documentForRole(role) !== id) this.detach(this.reference(role).current);
    this[groupField(role)] = id;
    this.created = true;
    if (group > 2) this.layout = 'grid';
    else if (this.layout === 'single') this.layout = 'columns';
    writeEditorLayout(this.layout);
    this.requestFocus(role);
    this.publish();
    return true;
  };

  editable(id) {
    const entry = this.session.entries.get(id);
    return !this.disposed && !this.session.disposed && !this.session.restoring
      && !!entry && !entry.metadata.readOnlyInEditor && !entry.buffer.isDisposed?.();
  }

  requestFocus(role) {
    this.focusedRole = role;
    this.pendingFocus = role;
    this.focusRequest += 1;
  }

  focus = (role = this.focusedRole) => {
    if (this.disposed || this.session.disposed || !this.reference(role)) return false;
    if (!layoutRoles(this.layout).includes(role) || !this.documentForRole(role)) role = 'primary';
    this.requestFocus(role);
    this.publish();
    this.flushFocus();
    return true;
  };

  flushFocus = () => {
    if (!this.pendingFocus || this.disposed || this.session.disposed || this.session.restoring) return false;
    const role = this.pendingFocus;
    const id = this.documentForRole(role);
    const model = this.session.getBuffer(id);
    const instance = this.reference(role)?.current;
    if (!model || model.isDisposed?.() || instance?.getModel() !== model) return false;
    const navigation = this.pendingNavigation;
    if (navigation && navigation.documentId === id && navigation.model === model && role === 'primary') {
      if (navigation.range?.isCurrent && !navigation.range.isCurrent()) {
        this.pendingNavigation = null; this.pendingFocus = null; return false;
      }
      const line = Math.max(1, Math.min(navigation.line, model.getLineCount()));
      if (navigation.range) {
        const stillCurrent = () => !this.disposed && !this.session.disposed && this.session.activeId === id
          && this.session.getBuffer(id) === model && instance.getModel() === model
          && (!navigation.range.isCurrent || navigation.range.isCurrent());
        const abandon = () => { this.pendingNavigation = null; this.pendingFocus = null; return false; };
        const maximum = model.getLineMaxColumn(line);
        const startColumn = Math.min(maximum, Math.max(1, navigation.range.startColumn));
        const endColumn = Math.min(maximum, Math.max(startColumn, navigation.range.endColumn));
        const selection = { startLineNumber: line, startColumn, endLineNumber: line, endColumn };
        instance.setSelection(selection);
        if (!stillCurrent()) return abandon();
        instance.revealRangeInCenter(selection);
        if (!stillCurrent()) return abandon();
        navigation.range.onReveal?.(instance, model, selection);
        if (!stillCurrent()) return abandon();
      } else {
        instance.setPosition({ lineNumber: line, column: 1 });
        instance.revealLineInCenter(line);
      }
      this.pendingNavigation = null;
    }
    this.pendingFocus = null;
    instance.focus();
    return true;
  };

  navigatePrimary = (documentId, line, range) => {
    const model = this.session.getBuffer(documentId);
    if (this.disposed || this.session.disposed || this.session.activeId !== documentId
      || !model || model.isDisposed?.() || !Number.isInteger(line)) return false;
    if (range && (!Number.isInteger(range.startColumn) || !Number.isInteger(range.endColumn)
      || range.endColumn < range.startColumn || range.isCurrent && !range.isCurrent())) return false;
    this.pendingNavigation = { documentId, model, line, ...(range ? { range: { ...range } } : {}) };
    this.requestFocus('primary');
    this.publish();
    return true;
  };

  open = (id) => this.openInGroup(id, 2);

  close = (role = 'secondary') => {
    if (role === 'primary' || !this.documentForRole(role)) return false;
    this.detach(this.reference(role)?.current);
    this[groupField(role)] = null;
    if (this.focusedRole === role || this.pendingFocus === role) this.requestFocus('primary');
    if (!EDITOR_ROLES.slice(1).some(item => this.documentForRole(item))) this.layout = 'single';
    writeEditorLayout(this.layout);
    this.publish();
    return true;
  };

  swap = () => {
    return this.swapGroups(1, 2);
  };

  swapGroups = (first, second) => {
    const a = roleForGroup(first), b = roleForGroup(second);
    if (!a || !b || a === b) return false;
    const left = this.documentForRole(a), right = this.documentForRole(b);
    if (!this.editable(left) || !this.editable(right)) return false;
    if (left !== right) {
      this.changing = true;
      try {
        if (a === 'primary') this.session.activate(right); else this[groupField(a)] = right;
        if (b === 'primary') this.session.activate(left); else this[groupField(b)] = left;
      }
      finally { this.changing = false; }
    }
    this.requestFocus(a);
    this.publish();
    return true;
  };

  detach(instance, model = instance?.getModel(), forget = false) {
    if (!instance || !model) return;
    if (instance.detachDocument) instance.detachDocument(model, { forget });
    else {
      if (instance.getModel() === model) instance.setModel(null);
      if (forget) instance.forgetDocumentView?.(model);
    }
  }

  beforeRemove = (id) => {
    if (this.pendingNavigation?.documentId === id) this.pendingNavigation = null;
    const model = this.session.getBuffer(id);
    for (const role of EDITOR_ROLES) {
      this.detach(this.reference(role).current, model, true);
      if (role !== 'primary' && this.documentForRole(role) === id) this.close(role);
    }
  };

  resolveTarget = (explicitId) => {
    const external = this.commandTargetProvider?.();
    if (external && (explicitId === undefined || explicitId === external.documentId)) return external;
    return resolveEditorTarget(this, explicitId);
  };

  dispose = () => {
    if (this.disposed) return;
    this.disconnect();
    for (const role of EDITOR_ROLES) {
      this.detach(this.reference(role).current);
      this.reference(role).current = null;
      if (role !== 'primary') this[groupField(role)] = null;
    }
    if (this.session.autoCloseProtectedIds === this.protectedIds) this.session.autoCloseProtectedIds = null;
    this.pendingFocus = null;
    this.pendingNavigation = null;
    this.disposed = true;
    this.listeners.clear();
  };
}
