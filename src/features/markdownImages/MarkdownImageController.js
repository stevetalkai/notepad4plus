// Source flows: fixed main EditorViewModel image insert/edit/paste/drop.
// Native code owns paths and files; this controller binds each request to the
// captured focused Markdown document and inserts only into that same model.
import { captureMarkdownImageTarget, markdownImageTargetCurrent } from './markdownImageTarget.js';
import { markdownImageErrorMessage } from './markdownImagePresentation.js';
import { MarkdownImageHostingActions } from './MarkdownImageHostingActions.js';

const initial = () => ({ edit: null, prompt: null, busy: false });

export class MarkdownImageController {
  constructor({ session, split, platform = session.platform, getBlocked = () => false, notify = () => {}, getLocale = () => 'en' }) {
    Object.assign(this, { session, split: split.controller ?? split, platform, getBlocked, notify, getLocale });
    this.snapshot = initial(); this.listeners = new Set(); this.sequence = 0;
    this.hosting = new MarkdownImageHostingActions(this);
  }
  getSnapshot = () => this.snapshot;
  subscribe = callback => { this.listeners.add(callback); return () => this.listeners.delete(callback); };
  publish = patch => { if (this.disposed) return; this.snapshot = { ...this.snapshot, ...patch }; this.listeners.forEach(callback => callback()); };
  dispose = () => {
    const edit = this.snapshot.edit;
    if (edit) void this.platform.cancelMarkdownImageEdit?.({ sessionId: edit.view.sessionId, documentId: edit.target.documentId }).catch(() => {});
    this.disposed = true; this.listeners.clear();
  };

  get open() {
    const state = this.snapshot;
    return !!state.edit || !!state.prompt;
  }
  current = target => !this.disposed && markdownImageTargetCurrent(target, this.session, this.split);
  capture = () => captureMarkdownImageTarget(this.session, this.split);
  available = () => !this.disposed && !this.snapshot.busy && !this.open && !this.getBlocked();
  warn = key => this.notify(key, {}, 'warning');
  saved = target => { if (target.path) return true; this.warn('app.no_file_path_document_not_saved'); return false; };
  fail = (error, key = 'app.markdown_image_asset_insert_failed_placeholder') => {
    if (error?.code === 'markdownImageChanged') this.warn('app.operation_canceled');
    else if (error?.code === 'markdownImageUnsupported') this.warn('app.markdown_image_insert_unsupported_file');
    else if (error?.code === 'markdownImageGifEditUnsupported') this.warn('app.markdown_image_gif_edit_unsupported');
    else if (error?.code === 'markdownImageUnsaved') this.warn('app.no_file_path_document_not_saved');
    else this.notify(key, { detail: markdownImageErrorMessage(error) }, 'error');
  };
  async run(task) {
    this.publish({ busy: true });
    try { return await task(); } finally { this.publish({ busy: false }); }
  }

  /** One undo step at the current cursor of the captured document. */
  insertText(target, markdown) {
    if (!this.current(target)) { this.warn('app.operation_canceled'); return false; }
    const editor = target.editor, range = editor.getSelection?.();
    if (!range) return false;
    editor.pushUndoStop();
    const accepted = editor.executeEdits('markdownImage', [{ range, text: markdown, forceMoveMarkers: true }]);
    editor.pushUndoStop();
    if (accepted === false) { this.fail({ code: 'editorUnavailable' }); return false; }
    editor.focus?.();
    return true;
  }
  /** Whole-document replacement in the captured editor, as one undo step. */
  replaceDocument(target, text) {
    if (!this.current(target)) { this.warn('app.operation_canceled'); return false; }
    const editor = target.editor;
    editor.pushUndoStop();
    const accepted = editor.executeEdits('markdownImage', [{ range: target.model.getFullModelRange(), text, forceMoveMarkers: true }]);
    editor.pushUndoStop();
    if (accepted === false) { this.fail({ code: 'editorUnavailable' }); return false; }
    return true;
  }
  /** The original batch result also applies to a document that is no longer shown. */
  replaceModelText(model, text) {
    model.pushStackElement();
    model.pushEditOperations([], [{ range: model.getFullModelRange(), text, forceMoveMarkers: true }], () => null);
    model.pushStackElement();
  }
  inserted(target, result) {
    if (!this.insertText(target, result.markdown)) return false;
    if (result.width && result.height) {
      this.notify('app.markdown_image_scaled_inserted_placeholder',
        { width: result.width, height: result.height, directory: result.assetDirectoryName });
    } else this.notify('app.markdown_image_assets_inserted_placeholder', { count: result.count, directory: result.assetDirectoryName });
    return true;
  }
  openEditor(target, view, reference = null) {
    this.publish({ edit: { id: ++this.sequence, view, target, reference, saving: false, error: null } });
  }
  async accept(target, result, reference = null) {
    if (result?.kind === 'cancelled') return false;
    if (!this.current(target)) {
      if (result?.sessionId) await this.platform.cancelMarkdownImageEdit({ sessionId: result.sessionId, documentId: target.documentId });
      this.warn('app.operation_canceled'); return false;
    }
    if (result?.kind === 'copy') {
      return this.inserted(target, await this.platform.insertMarkdownImageOriginal({ sessionId: result.sessionId, documentId: target.documentId }));
    }
    if (result?.kind === 'edit') { this.openEditor(target, result, reference); return true; }
    throw { code: 'markdownImageUnavailable' };
  }

  // Context menu “Insert Image…”.
  insert = async (target = this.capture()) => {
    if (!target || !this.available() || !this.saved(target)) return false;
    return this.run(async () => {
      try {
        const result = await this.platform.pickMarkdownImage({ documentId: target.documentId, locale: this.getLocale() });
        return await this.accept(target, result);
      } catch (error) { this.fail(error); return false; }
    });
  };

  // Image block “Edit Image…”: the original edits the referenced file in place.
  editExisting = async (target, reference) => {
    if (!target || !this.available() || !this.saved(target)) return false;
    if (!String(reference ?? '').trim()) { this.warn('app.markdown_image_insert_unsupported_file'); return false; }
    return this.run(async () => {
      try {
        return await this.accept(target, await this.platform.openMarkdownImageEdit({ documentId: target.documentId, reference }), reference);
      } catch (error) { this.fail(error); return false; }
    });
  };

  /** Paste: a clipboard image goes to the editor first; false continues text paste. */
  pasteImage = async ({ editor } = {}) => {
    const target = this.capture();
    if (!target || (editor && target.editor !== editor) || !this.available()
      || typeof this.platform.readMarkdownClipboardImage !== 'function') return false;
    let result;
    try {
      result = await this.platform.readMarkdownClipboardImage({ documentId: target.documentId, saved: !!target.path });
    } catch { return false; }
    if (result?.kind === 'none') return false;
    if (result?.kind === 'unsaved') { this.warn('app.no_file_path_document_not_saved'); return true; }
    try { await this.accept(target, result); } catch (error) { this.fail(error); }
    return true;
  };

  /** Native drop: images go into the saved Markdown file, other items are opened. */
  handleDrop = async ({ dropId, images }) => {
    const target = this.capture();
    if (this.disposed || this.getBlocked() || this.open || this.snapshot.busy) return false;
    if (!images || !target?.path) {
      try { await this.platform.openDroppedFiles({ dropId }); } catch (error) { this.fail(error); }
      return false;
    }
    return this.run(async () => {
      try {
        return this.inserted(target, await this.platform.insertDroppedMarkdownImages({ dropId, documentId: target.documentId }));
      } catch (error) { this.fail(error); return false; }
    });
  };

  save = async ({ quarterTurns, crop, size = null }) => {
    const edit = this.snapshot.edit;
    if (!edit || edit.saving) return false;
    if (!this.current(edit.target)) { this.cancelEdit(); this.warn('app.operation_canceled'); return false; }
    this.publish({ edit: { ...edit, saving: true, error: null } });
    try {
      const result = await this.platform.saveMarkdownImageEdit({ sessionId: edit.view.sessionId, documentId: edit.target.documentId,
        quarterTurns, crop, size });
      if (this.snapshot.edit?.id !== edit.id) return false;
      this.publish({ edit: null });
      if (result?.kind === 'replaced') { this.notify('app.saved_placeholder', { name: result.fileName }); return true; }
      return this.inserted(edit.target, result);
    } catch (error) {
      if (this.snapshot.edit?.id === edit.id) this.publish({ edit: { ...this.snapshot.edit, saving: false, error } });
      return false;
    }
  };
  cancelEdit = () => {
    const edit = this.snapshot.edit;
    if (!edit) return;
    this.publish({ edit: null });
    void this.platform.cancelMarkdownImageEdit({ sessionId: edit.view.sessionId, documentId: edit.target.documentId }).catch(() => {});
  };

  externalActions = {
    'image.insert': args => { void this.insert(targetFrom(args)); return true; },
    'image.edit': args => { void this.editExisting(targetFrom(args), args.block?.url); return true; },
    'image.insertHosted': args => { void this.hosting.insertLink(targetFrom(args)); return true; },
    'image.restoreLocal': args => { void this.hosting.restoreLocal(targetFrom(args), args.block?.url); return true; },
  };
}

export function targetFrom({ documentId, entry, editor, model, version, source, path, selectionSignature }) {
  return { documentId, entry, editor, model, version, source, path, selectionSignature };
}
