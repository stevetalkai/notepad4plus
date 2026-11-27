export function filterPaletteCommands(commands, query) {
  const needle = query.toLowerCase();
  return commands.filter(({ label, subtitle = '', keywords = [] }) =>
    label.toLowerCase().includes(needle) || subtitle.toLowerCase().includes(needle)
      || keywords.some(word => word.toLowerCase().includes(needle)));
}

export function paletteSelection(index, length, direction) {
  const last = Math.max(0, length - 1);
  return Math.max(0, Math.min(last, index + direction));
}

export function selectedPaletteCommand(commands, index) {
  const command = commands[index];
  return command?.available === false ? null : command ?? null;
}
