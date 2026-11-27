// Source: main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, LineMarkerStore.swift.
export const DEFAULT_LINE_MARKER_STYLE_ID = 'green';
export const LINE_MARKER_STYLES = Object.freeze([
  ['green', '#22C55E', '#15803D'],
  ['blue', '#3B82F6', '#1D4ED8'],
  ['yellow', '#F59E0B', '#B45309'],
  ['red', '#EF4444', '#B91C1C'],
  ['purple', '#A855F7', '#7E22CE'],
  ['gray', '#9CA3AF', '#4B5563'],
].map(([id, hex, darkHex]) => Object.freeze({ id, hex, darkHex,
  nameKey: `app.line_marker_${id}` })));

export function lineMarkerStyle(id) {
  return LINE_MARKER_STYLES.find((style) => style.id === id) ?? LINE_MARKER_STYLES[0];
}

