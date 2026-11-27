// Fixed main AIOperation (AIProvider.swift 43-89) and AITranslateSheet: the
// six quick operations. System prompts are the original constants verbatim;
// the user message is the input text itself.
export const AI_OPERATIONS = Object.freeze([
  { id: 'translate', icon: 'globe' },
  { id: 'summarize', icon: 'quote',
    prompt: 'Summarize the following text concisely. Keep the same language as the input unless the user explicitly asks for translation. Output only the summary.' },
  { id: 'fix-grammar', icon: 'check',
    prompt: 'Fix spelling and grammar errors in the following text. Preserve the original language. Output only the corrected text, with no explanation or commentary.' },
  { id: 'improve-writing', icon: 'wand',
    prompt: 'Improve the clarity and quality of the following text. Keep the same language and tone. Output only the improved text.' },
  { id: 'explain-code', icon: 'help',
    prompt: "Explain what the following code does, step by step. Be concise. Reply in the same language as the user's surrounding text when that can be inferred; otherwise use English." },
  { id: 'simplify', icon: 'minus',
    prompt: 'Simplify the following text so it is easier to understand. Preserve the original language and do not translate unless the user explicitly asks for translation. Keep the original meaning. Output only the simplified text.' },
]);

// The toolbar popover and the editor context menu leave out explain-code.
export const AI_TOOLBAR_OPERATIONS = AI_OPERATIONS.filter(operation => operation.id !== 'explain-code');

export const aiOperation = id => AI_OPERATIONS.find(operation => operation.id === id) ?? null;
export const aiOperationTitleKey = id => `app.ai.${id.replace(/-/g, '_')}`;
export const aiOperationConfirmKey = id => `app.ai.confirm_desc.${id.replace(/-/g, '_')}`;

export const translatePrompt = language =>
  `Translate the following text to ${language}. Output only the translated text, no explanation.`;

export const TRANSLATE_LANGUAGES = Object.freeze(['Chinese (Simplified)', 'Chinese (Traditional)', 'Spanish', 'French', 'German',
  'Japanese', 'Korean', 'Portuguese', 'Russian', 'Italian', 'Arabic', 'Dutch', 'Polish', 'Swedish', 'Turkish', 'Vietnamese',
  'Thai', 'Hindi', 'Indonesian', 'English']);

// Inputs this large always ask first (Swift Character count, i.e. graphemes).
export const LARGE_AI_INPUT = 30000;
export const QUICK_TIMEOUT_SECONDS = 50;

export function graphemeCount(text) {
  if (typeof Intl?.Segmenter !== 'function') return text.length;
  let count = 0;
  for (const _ of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)) count += 1;
  return count;
}
