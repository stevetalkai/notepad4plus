// Source: fixed main de52d696 EditorViewModel.swift:3842–3896,
// 7836–7852, 8054–8068 and ToolbarPinRecord.swift:24–33.
// These helpers display native-confirmed records; they never grant more slots.
const compareIds = (left, right) => {
  const a = left.id.normalize('NFC'), b = right.id.normalize('NFC');
  return a < b ? -1 : a > b ? 1 : 0;
};
const validSlot = slot => Number.isInteger(slot) && slot >= 1 && slot <= 9;

export function getToolbarPinnedScripts(plugins) {
  return plugins.filter(plugin => plugin.isPinned).sort((left, right) =>
    (left.pinnedAt ?? left.updatedAt) - (right.pinnedAt ?? right.updatedAt) || compareIds(left, right));
}

export function getShortcutPinnedScripts(plugins, locale) {
  // Foundation's localizedCaseInsensitiveCompare ignores case, not accents.
  const collator = new Intl.Collator(locale, { sensitivity: 'accent' });
  return plugins.filter(plugin => plugin.isPinned && validSlot(plugin.shortcutSlot)).sort((left, right) =>
    left.shortcutSlot - right.shortcutSlot
    || (left.kind === right.kind ? 0 : left.kind === 'builtIn' ? -1 : 1)
    || collator.compare(left.name, right.name) || compareIds(left, right));
}

export function getScriptForSlot(plugins, slot) {
  if (!validSlot(slot)) return null;
  return plugins.find(plugin => plugin.isPinned && plugin.shortcutSlot === slot) ?? null;
}
