// Menu clicks belong to the visible entry, including its confirmed library
// version. Keyboard commands resolve the current slot separately.
export function scriptNativeMenuTarget(command, library) {
  if (typeof command !== 'string' || !command.startsWith('script-menu:')) return null;
  try {
    const record = JSON.parse(command.slice('script-menu:'.length));
    if (!Array.isArray(record) || record.length !== 3) return null;
    const [id, slot, version] = record;
    if (typeof id !== 'string' || !Number.isInteger(slot) || slot < 1 || slot > 9
      || typeof version !== 'string' || version !== library.version) return null;
    return library.plugins.find(plugin => plugin.id === id && plugin.isPinned && plugin.shortcutSlot === slot) ?? null;
  } catch { return null; }
}
