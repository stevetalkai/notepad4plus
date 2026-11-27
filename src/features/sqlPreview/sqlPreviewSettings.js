// Fixed main SQLPreviewPreferences: one app-wide switch, enabled by default.
const KEY = 'sqlTablePreviewEnabled';
const storage = () => { try { return globalThis.localStorage; } catch { return null; } };

export function readSQLTablePreviewEnabled(store = storage()) {
  try {
    const value = store?.getItem(KEY);
    return value === null || value === undefined ? true : value !== 'false';
  } catch { return true; }
}

export function writeSQLTablePreviewEnabled(enabled, store = storage()) {
  try { store?.setItem(KEY, enabled ? 'true' : 'false'); } catch { /* Keep the in-memory choice. */ }
}

export const isSQLEntry = entry => {
  const model = entry?.buffer;
  return !!model && !model.isDisposed?.() && (model.requestedLanguage ?? model.getLanguageId?.()) === 'sql';
};
