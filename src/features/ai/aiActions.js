// Menu, toolbar, palette and context-menu ids for the AI features.
export const AI_OPERATION_PREFIX = 'ai-op-';

export async function handleAIAction({ id, ai, show, platform, target }) {
  if (!ai) return false;
  if (id === 'ai-settings') { await show({ type: 'settings', initialTab: 'ai', platform }); return true; }
  if (id === 'ai-writing-assistant') { ai.writing?.open(target); return true; }
  if (id === 'ai-humanize-markdown') { void ai.writing?.humanizeMarkdown(); return true; }
  if (id.startsWith(AI_OPERATION_PREFIX)) { void ai.controller.run(id.slice(AI_OPERATION_PREFIX.length), target); return true; }
  return false;
}
