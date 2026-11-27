import { buildPreviewPalette } from "./previewPalette.js";

export const PREVIEW_THEME_EVENT = "notepad-preview-theme-changed";
const palettes = new WeakMap();

export function previewPaletteForRoot(root) {
  return root ? palettes.get(root) : undefined;
}

export function applyPreviewTheme(root, definition, appearance) {
  if (!root?.style) return;
  const previous = palettes.get(root);
  const next = definition ? buildPreviewPalette(definition, appearance) : undefined;
  if (JSON.stringify(previous) === JSON.stringify(next)) return;
  for (const key of Object.keys(previous || {})) root.style.removeProperty(`--np-preview-${key}`);
  if (next) {
    for (const [key, value] of Object.entries(next)) root.style.setProperty(`--np-preview-${key}`, value);
    palettes.set(root, next);
    root.dataset.customPreviewTheme = "true";
  } else {
    palettes.delete(root);
    delete root.dataset.customPreviewTheme;
  }
  const Event = root.ownerDocument?.defaultView?.Event;
  if (Event) root.dispatchEvent(new Event(PREVIEW_THEME_EVENT));
}
