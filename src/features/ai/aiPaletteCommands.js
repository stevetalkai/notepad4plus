// Fixed main QuickActionPalette AI group (704-751): the six operations, the
// writing assistant and AI settings. The disabled chat is never listed.
// Extensions add rows after the operations through
// `aiPaletteCommands: ({ session, documentId, translate, unavailableReason }) => rows`,
// where unavailableReason is set when there is no document or no text.
import { t } from '../../i18n/zh-Hans.js';
import { contributions } from '../../extensions.js';
import { AI_OPERATION_PREFIX } from './aiActions.js';
import { AI_OPERATIONS, aiOperationTitleKey } from './aiOperations.js';

export function buildAIPaletteCommands(session, translate = t, documentId = session.activeId) {
  const entry = session.entries.get(documentId);
  const model = entry?.buffer;
  const hasText = model && !model.isDisposed?.() && (model.getValueLength?.() ?? model.getValue?.().length ?? 0) > 0;
  const documentReason = !entry ? translate('app.palette_document_required') : '';
  const textReason = (model?.streamed ? translate('app.error.largeFileAction') : documentReason) || (!hasText ? translate('app.ai_document_empty') : '');
  const row = (id, label, subtitle, keywords, reason) => ({ id, label, subtitle, group: 'ai', keywords,
    available: !reason, unavailableReason: reason });
  return [
    ...AI_OPERATIONS.map(({ id }) => row(`${AI_OPERATION_PREFIX}${id}`,
      translate('app.quickaction.ai_operation', { name: translate(aiOperationTitleKey(id)) }),
      translate('app.quickaction.ai_operation_subtitle'), ['ai', 'gpt', id], textReason)),
    ...contributions('aiPaletteCommands').flatMap(build => build({ session, documentId, translate, unavailableReason: textReason })),
    row('ai-settings', translate('app.quickaction.ai_settings'), '', ['ai', 'settings', 'api', 'key', 'model'], ''),
    row('ai-writing-assistant', translate('app.writing_assistant.title'), translate('app.quickaction.writing_assistant_subtitle'),
      ['ai', 'writing', 'assistant', 'humanize', 'rewrite'], documentReason),
  ];
}
