const captures = new Map();
function captureOfficial(locale, load) {
  if (!captures.has(locale)) captures.set(locale, load().then(() => [...globalThis._VSCODE_NLS_MESSAGES]));
  return captures.get(locale);
}

// These root modules contain data; esm/vs/nls.messages.js only reads the globals.
export const EDITOR_LOCALE_LOADERS = Object.freeze({
  en: () => captureOfficial('en', () => import('monaco-editor/esm/nls.messages.js')),
  'zh-Hans': () => captureOfficial('zh-Hans', () => import('monaco-editor/esm/nls.messages.zh-cn.js')),
  de: () => captureOfficial('de', () => import('monaco-editor/esm/nls.messages.de.js')),
  es: () => captureOfficial('es', () => import('monaco-editor/esm/nls.messages.es.js')),
  fr: () => captureOfficial('fr', () => import('monaco-editor/esm/nls.messages.fr.js')),
  it: () => captureOfficial('it', () => import('monaco-editor/esm/nls.messages.it.js')),
  ja: () => captureOfficial('ja', () => import('monaco-editor/esm/nls.messages.ja.js')),
  ko: () => captureOfficial('ko', () => import('monaco-editor/esm/nls.messages.ko.js')),
  ru: () => captureOfficial('ru', () => import('monaco-editor/esm/nls.messages.ru.js')),
  'pt-BR': () => import('../../i18n/monaco/pt-BR.json').then(module => module.default),
  sv: () => import('../../i18n/monaco/sv.json').then(module => module.default),
});
