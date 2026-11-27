import { getLocale, matchLocale } from './localeStore.js';
import { LOCALE_RESOURCES } from './resources.js';
import { contributions, registeredExtensions } from '../extensions.js';

// Extensions add `translations: { [locale]: { key: text } }`; the app's own
// strings come first.
let extensionStrings = { count: -1, tables: {} };
function extensionTable(locale) {
  if (extensionStrings.count !== registeredExtensions().length) {
    const tables = {};
    for (const translations of contributions('translations')) {
      for (const [id, strings] of Object.entries(translations)) tables[id] = { ...tables[id], ...strings };
    }
    extensionStrings = { count: registeredExtensions().length, tables };
  }
  return extensionStrings.tables[locale] ?? {};
}

function lookup(locale, key) {
  return LOCALE_RESOURCES[locale][key] ?? extensionTable(locale)[key];
}

export function tForLocale(locale, key, params = {}) {
  const value = lookup(matchLocale(locale) ?? 'en', key) ?? lookup('en', key) ?? key;
  return value.replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? `{${name}}`));
}

export function t(key, params = {}) {
  return tForLocale(getLocale(), key, params);
}

export function errorMessage(error) {
  const key = `app.error.${error?.code}`;
  const english = lookup('en', key);
  // Messages naming a file (from the original %@) take it from the detail.
  if (english && error?.detail && english.includes('{name}')) return t(key, { name: error.detail });
  const message = english ? t(key) : t('app.error.generic', {
    detail: error?.detail ?? error?.message ?? String(error),
  });
  return error?.detail && english ? `${message}\n${error.detail}` : message;
}
