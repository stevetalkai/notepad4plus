// Source: main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0,
// Sources/UI/EditorViewModel.swift (minimal-mode appearance and selection).
export const FOCUS_PREFERENCES_KEY = 'notepad-rebuild-focus-v1';

const palette = entries => Object.freeze(entries.map(([id, hex]) => Object.freeze({ id, hex })));

export const MINIMAL_BACKGROUNDS = palette([
  ['paper', '#FFF7D6'], ['white', '#FFFFFF'], ['mist', '#D9F7FF'], ['sage', '#DFF7D8'],
  ['sky', '#D7E8FF'], ['lavender', '#E9D8FF'], ['rose', '#FFE0E8'], ['warmGray', '#FFD8B5'],
]);

export const MINIMAL_TEXT_COLORS = palette([
  ['ink', '#111827'], ['slate', '#334155'], ['gray', '#4B5563'], ['brown', '#7C2D12'],
  ['blue', '#1D4ED8'], ['green', '#047857'], ['purple', '#7E22CE'], ['rose', '#BE123C'],
]);

export const MINIMAL_DEFAULTS = Object.freeze({
  backgroundId: 'paper', customBackground: '#FFF7D6', usesCustomBackground: false,
  textColorId: 'ink', customTextColor: '#111827', usesCustomTextColor: false, fontSize: 16,
});

// No fallback means validation only: invalid input returns null for the UI.
export function normalizeMinimalHex(value, fallback = null) {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  const raw = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  return /^[0-9A-Fa-f]{6}$/.test(raw) ? `#${raw.toUpperCase()}` : fallback;
}

const record = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const preset = (options, id, fallback) => options.some(option => option.id === id) ? id : fallback;

export function normalizeFocusPreferences(input) {
  const saved = record(input);
  const defaults = MINIMAL_DEFAULTS;
  return {
    backgroundId: preset(MINIMAL_BACKGROUNDS, saved.backgroundId, defaults.backgroundId),
    customBackground: normalizeMinimalHex(saved.customBackground, defaults.customBackground),
    usesCustomBackground: typeof saved.usesCustomBackground === 'boolean' ? saved.usesCustomBackground : false,
    textColorId: preset(MINIMAL_TEXT_COLORS, saved.textColorId, defaults.textColorId),
    customTextColor: normalizeMinimalHex(saved.customTextColor, defaults.customTextColor),
    usesCustomTextColor: typeof saved.usesCustomTextColor === 'boolean' ? saved.usesCustomTextColor : false,
    fontSize: Number.isInteger(saved.fontSize) ? Math.min(32, Math.max(12, saved.fontSize)) : defaults.fontSize,
  };
}

export function minimalColors(input) {
  const prefs = normalizeFocusPreferences(input);
  return {
    background: prefs.usesCustomBackground ? prefs.customBackground
      : MINIMAL_BACKGROUNDS.find(option => option.id === prefs.backgroundId).hex,
    foreground: prefs.usesCustomTextColor ? prefs.customTextColor
      : MINIMAL_TEXT_COLORS.find(option => option.id === prefs.textColorId).hex,
  };
}

// Callers select a preset with id + usesCustom:false, or a custom color with
// custom value + usesCustom:true. Invalid custom actions keep the displayed color.
export function patchFocusPreferences(current, patch) {
  const previous = normalizeFocusPreferences(current);
  const changes = record(patch);
  const next = normalizeFocusPreferences({ ...previous, ...changes });
  const displayed = minimalColors(previous);
  if (Object.prototype.hasOwnProperty.call(changes, 'customBackground')) {
    next.customBackground = normalizeMinimalHex(changes.customBackground, displayed.background);
  }
  if (Object.prototype.hasOwnProperty.call(changes, 'customTextColor')) {
    next.customTextColor = normalizeMinimalHex(changes.customTextColor, displayed.foreground);
  }
  return next;
}

export function readFocusPreferences(storage) {
  try { return normalizeFocusPreferences(JSON.parse(storage?.getItem(FOCUS_PREFERENCES_KEY) ?? '{}')); }
  catch { return normalizeFocusPreferences(); }
}

export function writeFocusPreferences(storage, prefs) {
  try {
    storage.setItem(FOCUS_PREFERENCES_KEY, JSON.stringify(normalizeFocusPreferences(prefs)));
    return true;
  } catch { return false; }
}
