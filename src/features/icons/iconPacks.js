// Source: main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0,
// Sources/Core/IconPack/{IconPackStore,ToolbarIconKey}.swift.
import { contributions, itemUsable } from '../../extensions.js';

function freeze(value) {
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object') freeze(child);
  }
  return Object.freeze(value);
}

export const DEFAULT_ICON_PACK_ID = 'builtin';

const BUILT_IN_ICON_PACKS = freeze([
  { id: 'builtin', name: 'Built-in', description: 'System SF Symbols', format: 'builtin',
    iconCornerRatio: 0, iconScaleRatio: 1.2, iconScaleOverrides: {} },
]);

// The app omits the workflow feature. "more" still uses the built-in icon.
export const NON_PIPELINE_ICON_KEYS = freeze([
  'sidebar', 'minimal-mode', 'mode-switch', 'open-file', 'save', 'save-as', 'print',
  'new-tab', 'search', 'bookmarks', 'symbols', 'minimap', 'column-select', 'snippets',
  'md-preview', 'history', 'ai', 'terminal', 'command-palette', 'about', 'my-app',
  'settings', 'folder', 'diff', 'pin', 'more',
]);

const keys = new Set(NON_PIPELINE_ICON_KEYS);

// Extensions add packs through `iconPacks: [pack]`, in the same shape plus
// `images`: { [icon key]: URL } for every key except "more", and optionally
// badge, guard() and usable() (see extensions.js).
export function iconPacks() {
  return [...BUILT_IN_ICON_PACKS, ...contributions('iconPacks')];
}

export function getIconPack(id) {
  const packs = iconPacks();
  return packs.find(pack => pack.id === id && itemUsable(pack)) ?? packs[0];
}

export function canSelectIconPack(id) {
  return getIconPack(id).id === id;
}

export function allowedIconPackId(id) {
  return canSelectIconPack(id) ? id : DEFAULT_ICON_PACK_ID;
}

// Presentation follows ToolbarResolvedIconView.
export function iconPresentation(packId, key, size) {
  const pack = getIconPack(packId);
  if (pack.format !== 'png' || !keys.has(key) || key === 'more' || !Object.hasOwn(pack.images, key)) {
    return { src: null, scale: 1, radius: 0 };
  }
  const rounded = pack.iconCornerRatio > 0;
  return {
    src: pack.images[key],
    scale: rounded ? 1 : pack.iconScaleOverrides[key] ?? pack.iconScaleRatio,
    radius: rounded ? size * pack.iconCornerRatio : 0,
  };
}
