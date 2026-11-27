export const SUPPORTED_LOCALES = Object.freeze([
  { id: 'zh-Hans', name: '简体中文' }, { id: 'en', name: 'English' },
  { id: 'de', name: 'Deutsch' }, { id: 'es', name: 'Español' },
  { id: 'fr', name: 'Français' }, { id: 'it', name: 'Italiano' },
  { id: 'ja', name: '日本語' }, { id: 'ko', name: '한국어' },
  { id: 'pt-BR', name: 'Português (Brasil)' }, { id: 'ru', name: 'Русский' },
  { id: 'sv', name: 'Svenska' },
].map(Object.freeze));

export const LOCALE_STORAGE_KEY = 'notepad.interfaceLanguage';
const supported = new Set(SUPPORTED_LOCALES.map(({ id }) => id));

export function matchLocale(value) {
  if (typeof value !== 'string') return null;
  const tag = value.trim().replaceAll('_', '-').toLowerCase();
  if (/^zh(?:$|-hans(?:-|$)|-cn(?:-|$)|-sg(?:-|$))/.test(tag)) return 'zh-Hans';
  if (tag === 'pt' || /^pt-br(?:-|$)/.test(tag)) return 'pt-BR';
  const base = tag.split('-')[0];
  return supported.has(base) ? base : null;
}

// main's L10n uses the preferred system localization, then its English bundle.
export function resolveSystemLocale(languages) {
  for (const language of Array.isArray(languages) ? languages : [languages]) {
    const matched = matchLocale(language);
    if (matched) return matched;
  }
  return 'en';
}

export function createLocaleStore({ storage, languages = () => ['en'] } = {}) {
  const listeners = new Set();
  const readLanguages = () => {
    try { return typeof languages === 'function' ? languages() : languages; }
    catch { return ['en']; }
  };
  let preference = 'system';
  try {
    const stored = storage?.getItem(LOCALE_STORAGE_KEY);
    if (stored === 'system' || supported.has(stored)) preference = stored;
  } catch { /* An unavailable storage area must not prevent editing. */ }
  let snapshot = Object.freeze({
    preference, locale: preference === 'system' ? resolveSystemLocale(readLanguages()) : preference,
  });
  const publish = nextPreference => {
    const locale = nextPreference === 'system' ? resolveSystemLocale(readLanguages()) : nextPreference;
    if (snapshot.preference === nextPreference && snapshot.locale === locale) return;
    snapshot = Object.freeze({ preference: nextPreference, locale });
    for (const listener of [...listeners]) listener();
  };
  return {
    getLocale: () => snapshot.locale,
    getLocalePreference: () => snapshot.preference,
    getSnapshot: () => snapshot,
    subscribeLocale(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    setLocale(value) {
      const next = value === 'system' ? 'system' : matchLocale(value);
      if (!next) throw new RangeError(`Unsupported interface language: ${String(value)}`);
      publish(next);
      try { storage?.setItem(LOCALE_STORAGE_KEY, next); } catch { /* Keep the session choice. */ }
      return snapshot.locale;
    },
    setSessionLocale(value) {
      const next = matchLocale(value);
      if (!next) throw new RangeError(`Unsupported interface language: ${String(value)}`);
      // A secondary window follows its owner's language without replacing the
      // user's stored "system" preference with a resolved language.
      if (snapshot.locale !== next) {
        snapshot = Object.freeze({ preference: snapshot.preference, locale: next });
        for (const listener of [...listeners]) listener();
      }
      return snapshot.locale;
    },
    refreshSystemLocale() { if (snapshot.preference === 'system') publish('system'); },
  };
}

function browserStorage() {
  try { return globalThis.window?.localStorage; } catch { return undefined; }
}
const store = createLocaleStore({
  storage: browserStorage(),
  languages: () => globalThis.navigator?.languages ?? [globalThis.navigator?.language ?? 'en'],
});
export const getLocale = store.getLocale;
export const getLocalePreference = store.getLocalePreference;
export const getLocaleSnapshot = store.getSnapshot;
export const setLocale = store.setLocale;
export const setSessionLocale = store.setSessionLocale;
export const subscribeLocale = store.subscribeLocale;
export const refreshSystemLocale = store.refreshSystemLocale;
