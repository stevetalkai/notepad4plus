import { themeCssVariables } from './themeSelection.js';
import { applyPreviewTheme } from '../preview/previewTheme.js';

// appearance.customTheme is a theme resolved by the custom theme source (see customThemes.js).
const applied = new WeakMap();
export function applyAppearance(root, appearance) {
  const custom = appearance.customTheme;
  const variables = custom ? custom.variables : themeCssVariables(appearance.themePackId);
  for (const key of applied.get(root) ?? []) if (!Object.hasOwn(variables, key)) root.style.removeProperty(key);
  for (const [key, value] of Object.entries(variables)) root.style.setProperty(key, value);
  applied.set(root, Object.keys(variables));
  root.dataset.theme = custom ? custom.scheme : appearance.theme;
  root.dataset.themePack = appearance.themePackId;
  root.dataset.iconPack = appearance.iconPackId;
  if (custom) root.dataset.customTheme = 'true'; else delete root.dataset.customTheme;
  applyPreviewTheme(root, custom?.editor, custom?.mode ?? appearance.theme);
}
