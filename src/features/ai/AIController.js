// Fixed main runAIOperation / executeAIOperation / applyAIResult
// (EditorViewModel.swift 2473-2582, 2820-2896): check the key, capture the
// focused editor's selection or whole text, confirm, ask the model (50 s),
// preview the result and apply it only to the unchanged source document.
import { desktop } from '../../platform/desktop.js';
import { t } from '../../i18n/zh-Hans.js';
import { aiErrorMessage, isAICancelled } from './aiMessages.js';
import { aiOperation, aiOperationConfirmKey, aiOperationTitleKey, graphemeCount, LARGE_AI_INPUT,
  QUICK_TIMEOUT_SECONDS, translatePrompt } from './aiOperations.js';
import { applyAIText, captureAISnapshot, updatedDocumentText } from './aiSnapshot.js';

const newRequestId = () => globalThis.crypto?.randomUUID?.() ?? `ai-${Date.now()}-${Math.random()}`;

export class AIController {
  constructor({ session, split, show, notify, openSettings = () => {}, platform = desktop, translate = t }) {
    Object.assign(this, { session, split, show, notify, openSettings, platform, translate });
    this.snapshot = { busy: false, title: '' };
    this.listeners = new Set();
    this.requestId = null;
  }

  getSnapshot = () => this.snapshot;
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  publish(patch) { this.snapshot = { ...this.snapshot, ...patch }; this.listeners.forEach(listener => listener()); }
  isBusy = () => this.snapshot.busy;

  /** Shared with the writing assistant and SQL assistant. */
  async ensureKey() {
    let settings;
    try { settings = await this.platform.getAiSettings(); }
    catch (error) { this.notify('app.ai_error', { detail: aiErrorMessage(error) }, 'error'); return null; }
    if (settings.hasKey) return settings;
    const answer = await this.show({ type: 'confirm', title: this.translate('app.ai_no_api_key'),
      message: this.translate('app.no_api_key_set_go_to_ai_settings'), approveLabel: this.translate('app.ai_settings') });
    if (answer === 'ok') this.openSettings('ai');
    return null;
  }

  /** The original NSAlert: run confirmation and/or the large-input warning. */
  async confirmRun({ description, input, title }) {
    const count = graphemeCount(input);
    const large = count >= LARGE_AI_INPUT;
    if (!description && !large) return true;
    const message = [description, large ? this.translate('app.ai_confirm_large_input_message',
      { count: new Intl.NumberFormat().format(count), title }) : null].filter(Boolean).join('\n\n');
    const answer = await this.show({ type: 'confirm', title: this.translate(large ? 'app.ai_confirm_large_input_title' : 'app.ai_confirm_run_title'),
      message, approveLabel: this.translate('app.ai.run') });
    return answer === 'ok';
  }

  run = async (id, target) => {
    const operation = aiOperation(id);
    if (!operation || this.snapshot.busy) return;
    const snapshot = captureAISnapshot(this.session, this.split, target);
    if (!snapshot) { this.notify('app.ai_no_active_document', {}, 'warning'); return; }
    const settings = await this.ensureKey();
    if (!settings) return;
    if (id === 'translate') {
      const choice = await this.show({ type: 'ai-translate', initial: settings.translateTarget });
      const language = typeof choice === 'object' && choice ? choice.language.trim() : '';
      if (!language) return;
      this.platform.saveAiSettings({ translateTarget: language }).catch(() => {});
      await this.execute({ systemPrompt: translatePrompt(language), title: this.translate('app.translate_arrow_placeholder', { language }), snapshot });
      return;
    }
    await this.execute({ systemPrompt: operation.prompt, title: this.translate(aiOperationTitleKey(id)),
      description: this.translate(aiOperationConfirmKey(id)), snapshot });
  };

  async execute({ systemPrompt, title, description = null, snapshot: captured }) {
    const snapshot = captured ?? captureAISnapshot(this.session, this.split);
    if (!snapshot) { this.notify('app.ai_no_active_document', {}, 'warning'); return; }
    if (!snapshot.text) { this.notify('app.ai_document_empty', {}, 'warning'); return; }
    const input = snapshot.selection?.text ?? snapshot.text;
    if (!await this.confirmRun({ description, input, title })) {
      this.notify('app.ai_operation_cancelled', {}, 'warning');
      return;
    }
    const requestId = this.requestId = newRequestId();
    this.publish({ busy: true, title });
    let text;
    try {
      ({ text } = await this.platform.aiComplete({ requestId, systemPrompt, userText: input, timeoutSeconds: QUICK_TIMEOUT_SECONDS }));
    } catch (error) {
      if (isAICancelled(error)) this.notify('app.ai_operation_cancelled', {}, 'warning');
      else this.notify('app.ai_error', { detail: aiErrorMessage(error) }, 'error');
      return;
    } finally {
      if (this.requestId === requestId) { this.requestId = null; this.publish({ busy: false, title: '' }); }
    }
    const application = { documentId: snapshot.documentId, entry: snapshot.entry, originalText: snapshot.text,
      updatedText: updatedDocumentText(snapshot, text) };
    const answer = await this.show({ type: 'ai-result',
      title: title + (snapshot.selection ? this.translate('app.ai_selection_suffix') : ''), original: input, result: text });
    if (answer !== 'apply') { this.notify('app.ai_result_discarded', {}, 'info'); return; }
    const problem = await applyAIText(this.session, application);
    if (problem === 'closed') this.notify('app.ai_target_document_closed', {}, 'warning');
    else if (problem === 'changed') this.notify('app.ai_document_changed_review', {}, 'warning');
  }

  cancel = () => {
    if (this.requestId) this.platform.cancelAiRequest(this.requestId).catch(() => {});
  };
}
