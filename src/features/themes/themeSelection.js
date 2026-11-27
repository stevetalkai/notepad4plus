import { DEFAULT_THEME_PACK_ID, getThemePack } from './themePacks.js';

// customThemes are the themes an extension's theme source currently lists.
export function canSelectThemePack(id, customThemes = []) {
  if (customThemes.some(theme => theme.id === id)) return true;
  return getThemePack(id).id === id;
}

export function allowedThemePackId(id, customThemes = []) {
  return canSelectThemePack(id, customThemes) ? id : DEFAULT_THEME_PACK_ID;
}

export function rgbCss(rgb, opacity = 1) {
  return `rgb(${rgb.map(value => `${Number((value * 100).toFixed(3))}%`).join(' ')} / ${opacity})`;
}

export function themeCssVariables(id) {
  const { colors } = getThemePack(id);
  return Object.fromEntries([
    ['--file', 'fileGroup'], ['--tab-color', 'tabGroup'], ['--edit', 'editGroup'],
    ['--script', 'scriptGroup'], ['--run-script', 'runScript'], ['--status-language', 'statusLanguage'],
  ].map(([property, group]) => [property, rgbCss(colors[group])]));
}
