import { allowedThemePackId, canSelectThemePack } from '../themes/themeSelection.js';
import { allowedIconPackId, canSelectIconPack } from '../icons/iconPacks.js';

export const APPEARANCE_KEY = 'notepad-rebuild-appearance-v1';

// Defaults and ranges follow main's EditorPreferencesStore and SettingsView.
export const EDITOR_DEFAULTS = Object.freeze({
  fontFamily: '', lineHeightMultiplier: 0, fontSize: 14, tabSize: 4, minimap: false, lineNumbers: true,
  renderWhitespace: 'none', autoSaveInterval: 30, stickyScroll: false,
  bracketPairColorization: true, autoClosingBrackets: true, indentGuides: true,
  cursorBlinking: 'blink', showRulers: false, rulers: Object.freeze([80, 120]),
  scrollBeyondLastLine: true, fontLigatures: false,
  highlightFullwidthPunctuation: true, fullwidthPunctuationHighlightScope: 'code',
});

const bounded = (value, min, max, fallback) => Number.isInteger(value)
  ? Math.min(max, Math.max(min, value)) : fallback;
const boolean = (value, fallback) => typeof value === 'boolean' ? value : fallback;

export function parseRulers(text) {
  const values = String(text).split(',').map((part) => part.trim())
    .filter((part) => /^\+?\d+$/.test(part)).map(Number)
    .filter((value) => Number.isSafeInteger(value) && value > 0);
  return [...new Set(values)];
}

export function normalizeAppearance(input = {}, dark = false, customThemes = []) {
  const saved = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const defaults = EDITOR_DEFAULTS;
  const result = {
    theme: ['light', 'dark'].includes(saved.theme) ? saved.theme : dark ? 'dark' : 'light',
    themePackId: allowedThemePackId(saved.themePackId, customThemes),
    iconPackId: allowedIconPackId(saved.iconPackId),
    sidebar: boolean(saved.sidebar, true), sidebarWidth: Number.isFinite(saved.sidebarWidth)
      ? Math.min(520, Math.max(200, saved.sidebarWidth)) : 240,
    columnSelection: boolean(saved.columnSelection, false),
    wordWrap: boolean(saved.wordWrap, false),
    largeFileNoticeSuppressed: boolean(saved.largeFileNoticeSuppressed, false),
    fontFamily: typeof saved.fontFamily === 'string' && saved.fontFamily.length <= 120 && !/[\u0000-\u001F\u007F]/.test(saved.fontFamily) ? saved.fontFamily : '',
    lineHeightMultiplier: Number.isFinite(saved.lineHeightMultiplier) && saved.lineHeightMultiplier >= 1 && saved.lineHeightMultiplier <= 2.5 ? saved.lineHeightMultiplier : 0,
    fontSize: bounded(saved.fontSize, 8, 48, defaults.fontSize),
    tabSize: bounded(saved.tabSize, 1, 8, defaults.tabSize),
    autoSaveInterval: [0, 10, 30, 60, 300].includes(saved.autoSaveInterval) ? saved.autoSaveInterval : defaults.autoSaveInterval,
    renderWhitespace: ['none', 'boundary', 'all'].includes(saved.renderWhitespace) ? saved.renderWhitespace : defaults.renderWhitespace,
    cursorBlinking: ['blink', 'smooth', 'phase', 'expand', 'solid'].includes(saved.cursorBlinking) ? saved.cursorBlinking : defaults.cursorBlinking,
    rulers: Array.isArray(saved.rulers) ? parseRulers(saved.rulers.join(',')) : [...defaults.rulers],
    fullwidthPunctuationHighlightScope: saved.fullwidthPunctuationHighlightScope === 'all' ? 'all' : 'code',
  };
  for (const key of ['minimap', 'lineNumbers', 'stickyScroll', 'bracketPairColorization', 'autoClosingBrackets',
    'indentGuides', 'showRulers', 'scrollBeyondLastLine', 'fontLigatures', 'highlightFullwidthPunctuation']) result[key] = boolean(saved[key], defaults[key]);
  return result;
}

export function readAppearance(storage, dark = false, customThemes = []) {
  let saved;
  try { saved = JSON.parse(storage?.getItem(APPEARANCE_KEY) ?? '{}'); } catch { /* Invalid or unavailable local settings use defaults. */ }
  // Column selection is temporary, as in main; it never survives a restart.
  return { ...normalizeAppearance(saved, dark, customThemes), columnSelection: false };
}

export function patchAppearance(current, patch, customThemes = []) {
  if ('themePackId' in patch && !canSelectThemePack(patch.themePackId, customThemes)) {
    const { themePackId: _rejected, ...otherChanges } = patch;
    patch = otherChanges;
  }
  if ('iconPackId' in patch && !canSelectIconPack(patch.iconPackId)) {
    const { iconPackId: _rejected, ...otherChanges } = patch;
    patch = otherChanges;
  }
  return normalizeAppearance({ ...current, ...patch }, false, customThemes);
}

export function writeAppearance(storage, appearance) {
  const { columnSelection: _temporary, customTheme: _runtimeTheme, ...persistent } = appearance;
  try { storage.setItem(APPEARANCE_KEY, JSON.stringify(persistent)); return true; }
  catch { return false; }
}
