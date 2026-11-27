// Fixed main ScriptAIPromptGuideBuilder: the prompt the offline guide shows,
// localized with the interface.
import { t } from '../../i18n/zh-Hans.js';

export const SCRIPT_PURPOSES = Object.freeze(['create', 'modify', 'review']);

/** The prompt the offline guide shows and the create/modify system prompt. */
export function buildScriptPrompt(goal, purpose, translate = t) {
  const section = `${translate('app.ai_prompt_purpose')}：${translate(`app.ai_prompt_purpose_${purpose}`)}\n`
    + `${translate(`app.ai_prompt_purpose_${purpose}_instruction`)}\n\n`
    + `${translate('app.script_goal')}：\n${goal.trim() || translate('app.please_describe_your_script_goal_here')}`;
  return translate('app.ai_prompt_template', { goal: section });
}
