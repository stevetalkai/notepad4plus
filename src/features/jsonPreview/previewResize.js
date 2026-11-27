// Source: fixed main de52d696 WebApp/src/previewResize.js; preserve its stored
// right-pane ratio and rounding so an existing preference has the same meaning.
export const DEFAULT_PREVIEW_WIDTH_RATIO = 0.5;
export const MIN_PREVIEW_WIDTH_RATIO = 0.2;
export const MAX_PREVIEW_WIDTH_RATIO = 0.8;
export const PREVIEW_WIDTH_RATIO_STORAGE_KEY = 'notepad.previewWidthRatio';

export function clampPreviewWidthRatio(value) {
  return Number.isFinite(value) ? Math.min(Math.max(value, MIN_PREVIEW_WIDTH_RATIO), MAX_PREVIEW_WIDTH_RATIO) : DEFAULT_PREVIEW_WIDTH_RATIO;
}
const round = value => Math.round(value * 1000) / 1000;
export function previewRatioFromHandleClientX(clientX, rect) {
  if (!rect || !Number.isFinite(rect.width) || rect.width <= 0) return DEFAULT_PREVIEW_WIDTH_RATIO;
  return clampPreviewWidthRatio(round((rect.right - clientX) / rect.width));
}
export function previewResizeFlexStyles(ratio) {
  ratio = clampPreviewWidthRatio(ratio);
  return { editor: { flex: `${round(1 - ratio)} 1 0%` }, preview: { flex: `${ratio} 1 0%` } };
}
export function readStoredPreviewWidthRatio(storage, key = PREVIEW_WIDTH_RATIO_STORAGE_KEY) {
  try {
    const stored = storage?.getItem?.(key);
    return stored == null || stored === '' ? DEFAULT_PREVIEW_WIDTH_RATIO : clampPreviewWidthRatio(Number(stored));
  } catch { return DEFAULT_PREVIEW_WIDTH_RATIO; }
}
export function writeStoredPreviewWidthRatio(storage, ratio, key = PREVIEW_WIDTH_RATIO_STORAGE_KEY) {
  try { storage?.setItem?.(key, String(clampPreviewWidthRatio(ratio))); } catch { /* Keep the current layout if storage is unavailable. */ }
}
