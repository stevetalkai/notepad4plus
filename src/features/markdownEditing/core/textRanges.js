// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/markdown/actions.js.
// Shared original descending UTF-16 text range normalization.
export function normalizeTextRanges(ranges) {
  if (!Array.isArray(ranges)) {
    return [];
  }
  return ranges
    .filter((range) => (
      Number.isInteger(range?.startOffset) &&
      Number.isInteger(range?.endOffset) &&
      range.endOffset > range.startOffset
    ))
    .sort((left, right) => right.startOffset - left.startOffset);
}
