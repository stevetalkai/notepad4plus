import { DEFAULT_SCRIPT_ID, SCRIPT_PLUGINS } from './scriptCatalog.js';

const catalog = new Map(SCRIPT_PLUGINS.map(plugin => [plugin.id, plugin]));
// Foundation whitespacesAndNewlines also contains U+200B, and excludes FEFF.
export const trimScriptName = text => text.replace(/^[\p{White_Space}\u200B]+|[\p{White_Space}\u200B]+$/gu, '');

export function scriptPluginName(plugin, t) {
  const key = plugin?.id === DEFAULT_SCRIPT_ID || plugin?.kind === 'builtIn' ? catalog.get(plugin.id)?.nameKey : null;
  return key ? t(key) : plugin?.name ?? '';
}

export function scriptPluginSummary(plugin, t) {
  const key = plugin?.id === DEFAULT_SCRIPT_ID || plugin?.kind === 'builtIn' ? catalog.get(plugin.id)?.summaryKey : null;
  return key ? t(key) : plugin?.summary ?? '';
}

// Source: fixed main EditorViewModel.uniqueScriptName, suggestedScriptSaveName.
export function uniqueScriptName(name, plugins, t) {
  const base = trimScriptName(name);
  if (!base) return t('app.my_script');
  // Swift String/Set equality recognizes canonically equivalent Unicode text.
  // Normalize only comparison keys so the saved spelling remains the user's.
  const key = text => trimScriptName(text).toLowerCase().normalize('NFC');
  const names = new Set(plugins.map(plugin => key(scriptPluginName(plugin, t))));
  if (!names.has(key(base))) return base;
  for (let suffix = 2; ; suffix++) {
    const candidate = `${base}-${suffix}`;
    if (!names.has(key(candidate))) return candidate;
  }
}

export function suggestedScriptCopyName(plugin, plugins, t) {
  const name = trimScriptName(scriptPluginName(plugin, t));
  return uniqueScriptName(!name || plugin.id === DEFAULT_SCRIPT_ID ? t('app.my_script')
    : t('app.placeholder_copy', { name }), plugins, t);
}
