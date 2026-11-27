export const DEFAULT_PRIMARY_EDITOR_WIDTH_RATIO = 0.5;
export const MIN_PRIMARY_EDITOR_WIDTH_RATIO = 0.25;
export const MAX_PRIMARY_EDITOR_WIDTH_RATIO = 0.75;
export const PRIMARY_EDITOR_WIDTH_RATIO_STORAGE_KEY = "notepad.primaryEditorWidthRatio";

export function clampPrimaryEditorWidthRatio(value) {
  if (!Number.isFinite(value)) {
    return DEFAULT_PRIMARY_EDITOR_WIDTH_RATIO;
  }
  return Math.min(
    Math.max(value, MIN_PRIMARY_EDITOR_WIDTH_RATIO),
    MAX_PRIMARY_EDITOR_WIDTH_RATIO
  );
}

export function primaryEditorRatioFromHandleClientX(clientX, groupRect) {
  if (!groupRect || !Number.isFinite(groupRect.width) || groupRect.width <= 0) {
    return DEFAULT_PRIMARY_EDITOR_WIDTH_RATIO;
  }

  const rawRatio = (clientX - groupRect.left) / groupRect.width;
  return clampPrimaryEditorWidthRatio(roundRatio(rawRatio));
}

export function splitEditorFlexStyles(primaryEditorWidthRatio) {
  const primaryRatio = clampPrimaryEditorWidthRatio(primaryEditorWidthRatio);
  const secondaryRatio = roundRatio(1 - primaryRatio);

  return {
    primary: { flex: `${primaryRatio} 1 0%` },
    secondary: { flex: `${secondaryRatio} 1 0%` },
  };
}

export function readStoredPrimaryEditorWidthRatio(
  storage,
  key = PRIMARY_EDITOR_WIDTH_RATIO_STORAGE_KEY
) {
  try {
    const stored = storage?.getItem?.(key);
    if (stored === null || stored === undefined || stored === "") {
      return DEFAULT_PRIMARY_EDITOR_WIDTH_RATIO;
    }
    return clampPrimaryEditorWidthRatio(Number(stored));
  } catch {
    return DEFAULT_PRIMARY_EDITOR_WIDTH_RATIO;
  }
}

export function writeStoredPrimaryEditorWidthRatio(
  storage,
  ratio,
  key = PRIMARY_EDITOR_WIDTH_RATIO_STORAGE_KEY
) {
  try {
    storage?.setItem?.(key, String(clampPrimaryEditorWidthRatio(ratio)));
  } catch {
    // Storage can be unavailable in restricted WebView contexts.
  }
}

function roundRatio(value) {
  return Math.round(value * 1000) / 1000;
}
