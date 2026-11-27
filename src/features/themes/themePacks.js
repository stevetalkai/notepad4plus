// Source: main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0,
// Sources/UI/Theme/ThemePack.swift. Keep raw RGB values and source ordering.
import { contributions, itemUsable } from '../../extensions.js';

export const DEFAULT_THEME_PACK_ID = 'sapphire';

function freezePack(pack) {
  return Object.freeze({ ...pack,
    colors: Object.freeze(Object.fromEntries(Object.entries(pack.colors)
      .map(([key, rgb]) => [key, Object.freeze(rgb)]))),
    previewDarkBg: Object.freeze(pack.previewDarkBg),
    previewDarkFg: Object.freeze(pack.previewDarkFg),
  });
}

const BUILT_IN_THEME_PACKS = Object.freeze([
  {
    id: 'sapphire', name: 'Sapphire', icon: 'sparkles',
    colors: {
      fileGroup: [0.298, 0.604, 0.976],
      tabGroup: [0.298, 0.780, 0.475],
      editGroup: [0.620, 0.439, 0.918],
      scriptGroup: [0.957, 0.600, 0.196],
      runScript: [0.298, 0.820, 0.400],
      statusLanguage: [0.102, 0.678, 0.761],
    },
    monacoThemeDark: 'sapphire-dark', monacoThemeLight: 'sapphire-light',
    previewDarkBg: [0.118, 0.118, 0.149], previewDarkFg: [0.851, 0.851, 0.851],
  },
].map(freezePack));

// Extensions add packs through `themePacks: [pack]`, in the same shape plus
// `editorThemes`: the Monaco definitions its monacoTheme names refer to, and
// optionally badge, guard() and usable() (see extensions.js).
export function themePacks() {
  return [...BUILT_IN_THEME_PACKS, ...contributions('themePacks')];
}

export function getThemePack(id) {
  const packs = themePacks();
  return packs.find(pack => pack.id === id && itemUsable(pack)) ?? packs[0];
}

export function editorThemeName(packId, mode) {
  const pack = getThemePack(packId);
  return mode === 'dark' ? pack.monacoThemeDark : pack.monacoThemeLight;
}
