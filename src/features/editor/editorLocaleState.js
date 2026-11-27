import { matchLocale } from '../../i18n/localeStore.js';

export const EDITOR_MESSAGE_COUNT = 2033;
export function validateEditorMessages(messages, fallback) {
  if (!Array.isArray(messages) || messages.length !== EDITOR_MESSAGE_COUNT) {
    throw new Error('The installed editor language has an incompatible message count.');
  }
  return Object.freeze(Array.from(messages, (message, index) => {
    const value = message ?? fallback?.[index];
    if (typeof value !== 'string') throw new Error(`Invalid editor message at ${index}.`);
    return value;
  }));
}

// Initialization is deliberately one-time: contribution labels and language() are
// captured during Monaco's first module evaluation. Updating only its globals later
// would mix languages and rebuilding models would lose undo history.
export function createEditorLocaleInitializer({ loaders, target = globalThis }) {
  let pending;
  let state = Object.freeze({ initialized: false, appliedLocale: 'en', requestedLocale: null, loadFailed: false });
  return {
    getState: () => state,
    initialize(requested) {
      if (pending) return pending;
      pending = (async () => {
        const requestedLocale = matchLocale(requested) ?? 'en';
        const english = validateEditorMessages(await loaders.en());
        let messages = english;
        let appliedLocale = 'en';
        let loadFailed = false;
        if (requestedLocale !== 'en' && loaders[requestedLocale]) {
          try {
            messages = validateEditorMessages(await loaders[requestedLocale](), english);
            appliedLocale = requestedLocale;
          } catch { loadFailed = true; }
        }
        target._VSCODE_NLS_MESSAGES = messages;
        target._VSCODE_NLS_LANGUAGE = appliedLocale === 'zh-Hans' ? 'zh-cn' : appliedLocale.toLowerCase();
        state = Object.freeze({ initialized: true, requestedLocale, appliedLocale, loadFailed });
        return state;
      })();
      return pending;
    },
  };
}
