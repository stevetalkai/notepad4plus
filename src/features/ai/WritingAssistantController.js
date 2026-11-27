// Fixed main writing assistant flow (EditorViewModel.swift 2584-3076): the
// sheet opens on the selection (or the whole document), each run uses that
// snapshot once, humanizer operations scan locally first, reports can be
// copied and replace previews are applied as a selection splice (the
// original applied the selection result to the whole document, see D1).
import { desktop } from '../../platform/desktop.js';
import { t } from '../../i18n/zh-Hans.js';
import { aiErrorMessage, isAICancelled } from './aiMessages.js';
import { QUICK_TIMEOUT_SECONDS } from './aiOperations.js';
import { applyAIText, captureAISnapshot, updatedDocumentText } from './aiSnapshot.js';
import { analyzeHumanizer, humanizerPromptSummary } from './humanizer.js';
import { writingOperation, writingSystemPrompt, writingUserText } from './writingAssistantPrompts.js';

const PROSE_LANGUAGES = new Set(['plaintext', 'markdown', 'mdx']);
const closedState = { open: false, running: false, input: '', result: null, findings: [], language: 'unknown',
  codeFile: false, documentId: null, runningTitle: '' };
const newRequestId = () => globalThis.crypto?.randomUUID?.() ?? `wa-${Date.now()}-${Math.random()}`;

export class WritingAssistantController {
  constructor({ session, split, ai, notify, decorations = null, platform = desktop, translate = t,
    writeClipboard = text => platform.writeClipboardText({ text }) }) {
    Object.assign(this, { session, split, ai, notify, decorations, platform, translate, writeClipboard });
    this.snapshot = closedState;
    this.listeners = new Set();
    this.openSnapshot = null;
    this.requestId = null;
    // The AI activity indicator reads { busy, title } like the quick operations.
    let last = null, cached = null;
    this.activity = { subscribe: this.subscribe, cancel: () => this.cancel(), getSnapshot: () => {
      if (this.snapshot !== last) { last = this.snapshot; cached = { busy: last.running, title: last.runningTitle }; }
      return cached;
    } };
  }

  getSnapshot = () => this.snapshot;
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  publish(patch) { this.snapshot = { ...this.snapshot, ...patch }; this.listeners.forEach(listener => listener()); }
  isBusy = () => this.snapshot.running;
  publishFindings(documentId, findings) { this.decorations?.publish(documentId, findings); }

  open = target => {
    const snapshot = captureAISnapshot(this.session, this.split, target);
    if (!snapshot) { this.notify('app.ai_no_active_document', {}, 'warning'); return false; }
    this.openSnapshot = snapshot;
    const language = snapshot.model.requestedLanguage ?? snapshot.model.getLanguageId?.() ?? 'plaintext';
    this.publishFindings(snapshot.documentId, []);
    this.publish({ ...closedState, open: true, documentId: snapshot.documentId,
      input: snapshot.selection?.text ?? snapshot.text, codeFile: !PROSE_LANGUAGES.has(language) });
    return true;
  };

  close = () => {
    this.cancel();
    this.openSnapshot = null;
    this.publish({ open: false, running: false, runningTitle: '' });
  };

  /** Fixed main runMarkdownHumanizeFromContextMenu. */
  humanizeMarkdown = async () => {
    const entry = this.session.entries.get(this.session.activeId);
    if (!entry) { this.notify('app.ai_no_active_document', {}, 'warning'); return; }
    const language = entry.buffer.requestedLanguage ?? entry.buffer.getLanguageId?.();
    if (!['markdown', 'mdx'].includes(language)) { this.notify('app.markdown_humanize_requires_markdown', {}, 'warning'); return; }
    if (this.open()) await this.run('humanize');
  };

  run = async (id, { allowsEmojis = false, draftRequest = '' } = {}) => {
    const operation = writingOperation(id);
    if (!operation || this.snapshot.running) return;

    if (!await this.ai.ensureKey()) return;
    const reused = this.openSnapshot?.documentId === this.session.activeId ? this.openSnapshot : null;
    this.openSnapshot = null;
    const snapshot = reused ?? captureAISnapshot(this.session, this.split);
    if (!snapshot) { this.notify('app.ai_no_active_document', {}, 'warning'); return; }
    if (!snapshot.text && !operation.allowsEmpty) { this.notify('app.ai_document_empty', {}, 'warning'); return; }
    const sourceText = snapshot.selection?.text ?? snapshot.text;
    let analysis = null;
    if (operation.humanizer) {
      analysis = analyzeHumanizer(sourceText, snapshot.selection?.startLine ?? 1, snapshot.selection?.startColumn ?? 1);
      this.publishFindings(snapshot.documentId, analysis.findings);
      this.publish({ findings: analysis.findings, language: analysis.language });
    } else {
      this.publishFindings(snapshot.documentId, []);
      this.publish({ findings: [] });
    }
    if (!sourceText.trim() && !operation.allowsEmpty) return;
    const title = this.translate(`app.writing_assistant.operation.${id}`);
    const userText = writingUserText(operation, { sourceText, draftRequest,
      analysisSummary: analysis ? humanizerPromptSummary(analysis) : null });
    if (!await this.ai.confirmRun({ description: null, input: userText, title })) {
      this.notify('app.ai_operation_cancelled', {}, 'warning');
      return;
    }
    const requestId = this.requestId = newRequestId();
    this.publish({ running: true, runningTitle: title, result: null, input: sourceText, documentId: snapshot.documentId });
    let output;
    try {
      ({ text: output } = await this.platform.aiComplete({ requestId, timeoutSeconds: QUICK_TIMEOUT_SECONDS, userText,
        systemPrompt: writingSystemPrompt(id, { allowsEmojis, language: analysis?.language ?? 'unknown' }) }));
    } catch (error) {
      if (isAICancelled(error)) this.notify('app.ai_operation_cancelled', {}, 'warning');
      else this.notify('app.ai_error', { detail: aiErrorMessage(error) }, 'error');
      return;
    } finally {
      if (this.requestId === requestId) { this.requestId = null; this.publish({ running: false, runningTitle: '' }); }
    }
    if (!this.snapshot.open) return;
    const resultText = output.trim();
    this.publish({ result: {
      title: title + (snapshot.selection ? this.translate('app.ai_selection_suffix') : ''),
      mode: operation.report ? 'report' : 'replace', input: sourceText, output: resultText,
      application: operation.report ? null : { documentId: snapshot.documentId, entry: snapshot.entry,
        originalText: snapshot.text, updatedText: updatedDocumentText(snapshot, resultText) } } });
    if (operation.report) this.notify('app.writing_assistant.report_ready', {}, 'info');
  };

  apply = async () => {
    const application = this.snapshot.result?.application;
    if (!application) return;
    this.publishFindings(application.documentId, []);
    const problem = await applyAIText(this.session, application);
    this.close();
    if (problem === 'closed') this.notify('app.ai_target_document_closed', {}, 'warning');
    else if (problem === 'changed') this.notify('app.ai_document_changed_review', {}, 'warning');
  };

  discard = () => {
    if (this.snapshot.documentId) this.publishFindings(this.snapshot.documentId, []);
    this.publish({ result: null, input: '', findings: [] });
    this.notify('app.ai_result_discarded', {}, 'info');
  };

  copy = async () => {
    const output = this.snapshot.result?.output;
    if (!output) return;
    try { await this.writeClipboard(output); this.notify('app.copied_to_clipboard', {}, 'success'); }
    catch (error) { this.notify('app.ai_error', { detail: aiErrorMessage(error) }, 'error'); }
  };

  cancel = () => {
    if (this.requestId) this.platform.cancelAiRequest(this.requestId).catch(() => {});
  };

  /** Jumps the primary editor to a local finding. */
  reveal = finding => {
    const target = this.split.resolveTarget?.(this.snapshot.documentId);
    const editor = target?.editor;
    if (!editor || target.documentId !== this.snapshot.documentId) return;
    editor.setPosition?.({ lineNumber: finding.line, column: finding.startColumn });
    editor.revealLineInCenter?.(finding.line);
  };
}
