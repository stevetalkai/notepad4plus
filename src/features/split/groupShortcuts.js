import { EDITOR_LAYOUTS } from './editorGroups.js';

export function editorGroupShortcut(event, platform = '') {
  if (event.isComposing || event.keyCode === 229 || event.repeat || event.shiftKey || event.getModifierState?.('AltGraph')) return null;
  const mac = /Mac/.test(platform);
  if (!event.ctrlKey || (mac ? !event.metaKey || event.altKey : !event.altKey || event.metaKey)) return null;
  const number = /^Digit([1-4])$/.exec(event.code ?? '')?.[1] ?? (/^[1-4]$/.test(event.key) ? event.key : null);
  if (number) return `layout-${EDITOR_LAYOUTS[Number(number) - 1]}`;
  return event.code === 'ArrowRight' ? 'move-tab-next-group' : null;
}
