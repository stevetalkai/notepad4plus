import { primaryMarkdownPreviewEntry, markdownModelVersion } from './markdownPreviewTarget.js';
import { markdownPreviewResources, validMarkdownAssets } from './markdownPreviewResources.js';
import { MarkdownPreviewSync } from './MarkdownPreviewSync.js';
import { readStoredMarkdownSyncEnabled, writeStoredMarkdownSyncEnabled } from './syncPreference.js';
import { installMarkdownPreviewClipboard, markdownPreviewFullText } from './markdownPreviewClipboard.js';
import { codeCopyPayloadFromTarget } from './codeBlockCopy.js';
import { sourceLineFromPreviewTarget } from './connectionLine.js';
import { sourceLineFromTaskCheckboxTarget, toggleMarkdownTaskMarker } from './taskList.js';
import { t } from '../../i18n/zh-Hans.js';
import { MarkdownPreviewContextActions } from './MarkdownPreviewContextActions.js';
import { PREVIEW_THEME_EVENT, previewPaletteForRoot } from '../preview/previewTheme.js';

const initial = () => ({ enabled: false, documentId: null, blocks: [], headings: [], rendering: false,
  error: null, copyError: null, linkError: null, resourceWarning: null, unreadableImages: [], authorizationNeeded: false,
  authorizing: false, tocOpen: false, connectionLine: null, notice: null, contextMenu: null, imageCopyError: null });
const storage = () => { try { return globalThis.localStorage; } catch { return null; } };

export class MarkdownPreviewController {
  constructor({ session, split, platform = session.platform, enabled = false, getBlocked = () => false, onClose, onCopied,
    loadRenderer = () => import('./core/browser.js'), resources = markdownPreviewResources(platform),
    makeRequestId = () => crypto.randomUUID(), frame = callback => requestAnimationFrame(callback), cancelFrame = id => cancelAnimationFrame(id),
    setTimer = (callback, delay) => setTimeout(callback, delay), clearTimer = id => clearTimeout(id), syncOptions = {} }) {
    Object.assign(this, { session, split: split.controller ?? split, platform, enabled, getBlocked, onClose, onCopied,
      loadRenderer, resources, makeRequestId, frame, cancelFrame, setTimer, clearTimer });
    this.snapshot = { ...initial(), syncEnabled: readStoredMarkdownSyncEnabled(storage()) };
    this.listeners = new Set(); this.ticket = this.copyTicket = this.choiceTicket = 0; this.stages = new Set(); this.copyTimers = new Set();
    this.themeEpoch = 0;
    this.sync = new MarkdownPreviewSync(this, { frame, cancelFrame, setTimer, clearTimer, ...syncOptions });
    this.contextActions = new MarkdownPreviewContextActions(this);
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
  context = () => {
    const entry = this.enabled && !this.disposed ? primaryMarkdownPreviewEntry(this.session) : null;
    if (!entry) return null;
    return { documentId: this.session.activeId, entry, model: entry.buffer, version: markdownModelVersion(entry.buffer),
      path: entry.metadata.path, language: entry.buffer.requestedLanguage ?? entry.buffer.getLanguageId?.() };
  };
  valid = context => !!context && !this.disposed && this.enabled && !this.session.disposed && !this.session.restoring
    && this.session.activeId === context.documentId && this.session.entries.get(context.documentId) === context.entry
    && context.entry.buffer === context.model && !context.model.isDisposed?.() && context.entry.metadata.path === context.path
    && markdownModelVersion(context.model) === context.version && primaryMarkdownPreviewEntry(this.session) === context.entry;
  validRendered = () => this.valid(this.renderedContext) && this.editor?.getModel?.() === this.renderedContext.model && !!this.preview;
  setEnabled = enabled => { if (this.enabled !== !!enabled) { this.enabled = !!enabled; this.reconcile(); } };
  attachEditor = () => {
    const editor = this.split.primaryEditor.current;
    if (this.editor === editor) return;
    this.sync.disconnect(); this.editorListener?.dispose(); this.editor = editor;
    this.editorListener = editor?.onDidChangeModel?.(this.reconcile); this.sync.bind(editor, this.preview);
  };
  reconcile = () => {
    if (this.disposed) return;
    this.attachEditor();
    const context = this.context(), previous = this.lastContext;
    if (!context) {
      if (previous || this.snapshot.enabled) {
        this.invalidate(); this.modelListener?.dispose(); this.lastContext = this.renderedContext = null;
        this.releaseAssets(); this.sync.disconnect(); this.preview?.replaceChildren(); this.publish(initial());
      }
      return;
    }
    if (previous?.entry === context.entry && previous.model === context.model && previous.version === context.version
      && previous.path === context.path && previous.language === context.language) {
      this.sync.bind(this.editor, this.preview); return;
    }
    const switched = previous?.entry !== context.entry || previous?.model !== context.model;
    this.lastContext = context; this.invalidate(); this.copyTicket++;
    if (switched) {
      this.modelListener?.dispose(); this.modelListener = context.model.onDidChangeContent?.(this.changed);
      this.renderedContext = null; this.releaseAssets(); this.sync.clearAlignment(); this.sync.clearConnection(); this.preview?.replaceChildren();
      this.publish({ ...initial(), enabled: true, documentId: context.documentId, rendering: true });
    } else {
      this.sync.clearConnection();
      this.publish({ enabled: true, documentId: context.documentId, rendering: true, copyError: null, linkError: null, authorizing: false });
    }
    this.schedule();
  };
  changed = event => { this.sync.edited(event); this.reconcile(); };
  invalidate = () => {
    this.contextActions.invalidate();
    this.ticket++; this.choiceTicket++;
    if (this.preview) this.preview.dataset.previewCurrent = 'false';
    if (this.renderFrame != null) this.cancelFrame(this.renderFrame);
    this.renderFrame = null;
    for (const node of this.stages) node.remove(); this.stages.clear();
  };
  schedule = () => {
    if (!this.preview || !this.valid(this.lastContext)) return;
    this.renderFrame = this.frame(() => {
      this.renderFrame = this.frame(() => { this.renderFrame = null; void this.refresh(); });
    });
  };
  attachPreview = node => {
    if (node === this.preview) return;
    this.invalidate(); this.removeClipboard?.(); this.removeThemeListener?.();
    if (!node) { this.preview = null; this.sync.disconnect(); return; }
    this.preview = node;
    const root = node.ownerDocument?.documentElement;
    const repaint = () => {
      this.themeEpoch++;
      if (!this.validRendered()) return;
      const current = this.preview;
      void this.loadRenderer().then(renderer => renderer.renderMermaidDiagrams(current, {
        palette: previewPaletteForRoot(root), repaint: true,
      })).then(() => { if (this.preview === current && this.validRendered()) this.sync.refresh(); }).catch(() => {});
    };
    root?.addEventListener?.(PREVIEW_THEME_EVENT, repaint);
    this.removeThemeListener = () => root?.removeEventListener?.(PREVIEW_THEME_EVENT, repaint);
    this.removeClipboard = installMarkdownPreviewClipboard(node, this.platform, this.failCopy);
    this.sync.bind(this.editor, node); this.schedule();
  };
  attachLayout = row => { this.row = row; this.sync.connection(); };
  release = assets => { if (assets) void Promise.resolve().then(() => this.resources.release(assets)).catch(() => {}); };
  releaseAssets = () => { const assets = this.assets; this.assets = null; this.release(assets); };
  refresh = async () => {
    const context = this.context(), preview = this.preview;
    if (!this.valid(context) || !preview) return;
    const ticket = ++this.ticket, requestId = this.makeRequestId(), current = () => ticket === this.ticket && this.preview === preview && this.valid(context);
    this.contextActions.invalidate();
    this.publish({ rendering: true, error: null, authorizing: false, imageCopyError: null });
    let assets = null, stage;
    try {
      const text = context.model.getValue(), renderer = await this.loadRenderer();
      if (!current()) return;
      let resourceWarning = null;
      try {
          assets = await this.resources.prepare({ documentId: context.path ? context.documentId : null, requestId, text });
          if (!validMarkdownAssets(assets, requestId)) throw { code: 'markdownPreviewUnavailable' };
      } catch (error) {
        if (context.path || error?.code !== 'desktopRequired') resourceWarning = error;
        this.release(assets); assets = null;
      }
      if (!current()) return;
      const result = await renderer.processMarkdownPreview(text, { baseURL: assets?.baseURL ?? null,
        imageURLs: assets?.imageURLs ?? {}, enableCodeCopyButtons: true });
      if (!current()) return;
      stage = preview.ownerDocument.createElement('div'); stage.className = 'markdown-preview-rendered markdown-preview-staging';
      stage.style.width = `${Math.max(1, preview.clientWidth - 56)}px`; stage.innerHTML = result.html;
      // A separate, hidden mounted node lets Mermaid measure SVG without ever
      // replacing a newer render. Only this node is moved after the final check.
      stage.setAttribute('aria-hidden', 'true'); stage.inert = true; preview.append(stage); this.stages.add(stage);
      this.localizeCodeButtons(stage);
      let epoch;
      do {
        epoch = this.themeEpoch;
        await renderer.renderMermaidDiagrams(stage, { palette: previewPaletteForRoot(preview.ownerDocument?.documentElement), repaint: true });
      } while (current() && epoch !== this.themeEpoch);
      if (!current()) return;
      this.sync.clearAlignment(); this.sync.clearConnection();
      stage.classList.remove('markdown-preview-staging'); stage.style.width = ''; stage.removeAttribute('aria-hidden'); stage.inert = false;
      preview.replaceChildren(stage); this.stages.delete(stage);
      preview.dataset.previewCurrent = 'true';
      const oldAssets = this.assets; this.assets = assets; assets = null; this.release(oldAssets);
      this.renderedContext = context;
      const blocks = Array.isArray(result.blocks) ? result.blocks : [], headings = blocks.filter(block => block.type === 'heading');
      this.publish({ enabled: true, documentId: context.documentId, blocks, headings, rendering: false,
        error: result.error, resourceWarning, unreadableImages: this.assets?.warnings ?? [],
        authorizationNeeded: this.assets?.authorizationNeeded ?? false, tocOpen: headings.length ? this.snapshot.tocOpen : false });
      this.sync.bind(this.editor, preview); this.sync.refresh();
    } catch (error) { if (current()) this.publish({ rendering: false, error }); }
    finally { if (assets) this.release(assets); if (stage && this.stages.delete(stage)) stage.remove(); }
  };
  localizeCodeButtons = root => {
    root.querySelectorAll('[data-markdown-code-copy="true"]').forEach(button => {
      button.textContent = t('app.copy'); button.setAttribute('aria-label', t('app.markdown_copy_code'));
    });
  };
  setSyncEnabled = (value, { fromEdit = false, clear = true } = {}) => {
    const enabled = !!value; writeStoredMarkdownSyncEnabled(storage(), enabled);
    this.publish({ syncEnabled: enabled, notice: fromEdit ? { localizationKey: 'app.markdown_sync_disabled_for_editing' } : null });
    if (clear) { if (enabled) this.sync.refresh(); else { this.sync.mark('layout'); this.sync.clearAlignment(); this.sync.connection(); } }
  };
  setTocOpen = value => this.publish({ tocOpen: !!value && !!this.snapshot.headings.length });
  close = () => { this.setEnabled(false); this.onClose?.(); };
  revealLine = line => {
    if (!this.validRendered() || this.getBlocked() || !Number.isInteger(line)) return false;
    const editor = this.editor, model = this.renderedContext.model;
    if (line < 1 || line > model.getLineCount()) return false;
    editor.setPosition({ lineNumber: line, column: 1 }); editor.revealLineNearTop?.(line); this.sync.connection(line); return true;
  };
  revealHeading = heading => {
    if (!this.snapshot.headings.includes(heading) || !this.validRendered() || this.getBlocked()) return false;
    this.preview.querySelector(`[data-md-block-id="${heading.id}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    return this.revealLine(heading.startLine);
  };
  toggleTask = line => {
    if (!this.validRendered() || this.getBlocked()) return false;
    const context = this.renderedContext, editor = this.editor;
    if (context.entry.metadata.readOnly || context.entry.metadata.readOnlyInEditor || editor.getRawOptions?.().readOnly) return false;
    if (line < 1 || line > context.model.getLineCount()) return false;
    const before = context.model.getLineContent(line), text = toggleMarkdownTaskMarker(before);
    if (text === null) return false;
    const wasPrecise = this.snapshot.syncEnabled;
    editor.pushUndoStop?.(); editor.executeEdits('markdown-task', [{ range: { startLineNumber: line, startColumn: 1,
      endLineNumber: line, endColumn: context.model.getLineMaxColumn(line) }, text }]); editor.pushUndoStop?.();
    editor.setPosition({ lineNumber: line, column: 1 }); if (!wasPrecise) editor.revealLineNearTop?.(line); return true;
  };
  handleClick = event => {
    if (!this.preview?.contains(event.target)) return;
    const code = codeCopyPayloadFromTarget(event.target, this.preview);
    if (code) { event.preventDefault(); event.stopPropagation(); void this.copyCode(code); return; }
    const task = sourceLineFromTaskCheckboxTarget(event.target, this.preview);
    if (task !== null) { event.preventDefault(); event.stopPropagation(); this.toggleTask(task); return; }
    const anchor = event.target.closest?.('a[href]'), sourceLine = sourceLineFromPreviewTarget(event.target, this.preview);
    if (!anchor) { this.revealLine(sourceLine); return; }
    // Every preview link is handled here; unknown protocols must never navigate
    // the application webview to a file or executable URL.
    event.preventDefault(); event.stopPropagation();
    if (!this.validRendered() || this.getBlocked()) return;
    const href = anchor.getAttribute('href') ?? '';
    if (!href.trim()) return;
    if (href.startsWith('#')) {
      const ids = new Set([href.slice(1)]); try { ids.add(decodeURIComponent(href.slice(1))); } catch { /* Keep raw ID. */ }
      [...this.preview.querySelectorAll('[id]')].find(node => ids.has(node.id))?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      this.revealLine(sourceLine); return;
    }
    try {
      const url = new URL(href, this.assets?.baseURL ?? globalThis.location?.href);
      if (['http:', 'https:', 'mailto:'].includes(url.protocol)) void this.openLink(url.href);
    } catch { /* A malformed link cannot be opened. */ }
  };
  handleContextMenu = event => this.contextActions.open(event);
  openLink = async url => {
    const context = this.renderedContext;
    try { await this.platform.openMarkdownExternalURL({ url }); }
    catch (error) { if (this.valid(context)) this.publish({ linkError: error }); }
  };
  copyText = async text => {
    const context = this.renderedContext, ticket = ++this.copyTicket;
    if (!text || !this.valid(context)) return false;
    this.publish({ copyError: null });
    try { await this.platform.writeClipboardText({ text, columnBlockLineCount: null }); return true; }
    catch (error) { if (ticket === this.copyTicket && this.valid(context)) this.publish({ copyError: error }); return false; }
  };
  copyAll = () => this.copyText(markdownPreviewFullText(this.preview));
  copyCode = async ({ button, text }) => {
    const context = this.renderedContext;
    if (!await this.copyText(text) || !this.valid(context) || !this.preview.contains(button)) return;
    const token = this.makeRequestId(); button.dataset.copyToken = token; button.dataset.copyState = 'copied';
    button.textContent = t('app.markdown_copied'); button.setAttribute('aria-label', t('app.markdown_copied_code'));
    const timer = this.setTimer(() => {
      this.copyTimers.delete(timer);
      if (!this.valid(context) || !this.preview.contains(button) || button.dataset.copyToken !== token) return;
      delete button.dataset.copyToken; delete button.dataset.copyState; this.localizeCodeButtons(button.parentElement);
    }, 1200); this.copyTimers.add(timer);
  };
  failCopy = error => { if (this.validRendered()) this.publish({ copyError: error }); };
  authorizeImages = async () => {
    const context = this.renderedContext, assets = this.assets, ticket = ++this.choiceTicket;
    if (!this.valid(context) || !assets || !this.snapshot.authorizationNeeded || this.snapshot.authorizing || this.getBlocked()) return false;
    this.publish({ authorizing: true });
    try {
      const result = await this.resources.authorize(assets);
      if (!this.valid(context) || this.assets !== assets || ticket !== this.choiceTicket) return false;
      if (!validMarkdownAssets(result, assets.requestId) || result.contextId !== assets.contextId) throw { code: 'markdownPreviewUnavailable' };
      this.assets = result;
      this.publish({ authorizing: false, unreadableImages: result.warnings, authorizationNeeded: result.authorizationNeeded });
      if (!result.cancelled) await this.refresh(); return !result.cancelled;
    } catch (error) {
      if (this.valid(context) && ticket === this.choiceTicket) this.publish({ authorizing: false, resourceWarning: error }); return false;
    }
  };
  dispose = () => {
    if (this.disposed) return;
    this.invalidate(); this.copyTicket++; this.removeSession?.(); this.removeSplit?.(); this.removeThemeListener?.(); this.modelListener?.dispose(); this.editorListener?.dispose();
    this.removeClipboard?.(); this.copyTimers.forEach(timer => this.clearTimer(timer)); this.copyTimers.clear();
    this.sync.disconnect(); this.releaseAssets(); this.disposed = true; this.listeners.clear();
  };
}
