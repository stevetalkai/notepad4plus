// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/devicePreview.js.
import { contributions, itemUsable } from "../../extensions.js";

export const HTML_DEVICE_PREVIEW_STORAGE_KEY = "notepad.htmlDevicePreview";

export const HTML_DEVICE_PREVIEW_MODE = Object.freeze({
  responsive: "responsive",
  desktop: "desktop",
});

const DESKTOP_PRESETS = Object.freeze([
  { id: "desktop-1440", label: "1440 × 900", width: 1440, height: 900 },
  { id: "desktop-1920", label: "1920 × 1080", width: 1920, height: 1080 },
  { id: "desktop-1366", label: "1366 × 768", width: 1366, height: 768 },
  { id: "desktop-1280", label: "1280 × 800", width: 1280, height: 800 },
]);

export const DEFAULT_HTML_DEVICE_PREVIEW = Object.freeze({
  mode: HTML_DEVICE_PREVIEW_MODE.responsive,
  width: DESKTOP_PRESETS[0].width,
  height: DESKTOP_PRESETS[0].height,
});

const MIN_VIEWPORT_DIMENSION = 240;
const MAX_VIEWPORT_DIMENSION = 5120;

// Fixed-size device groups after the responsive mode. Extensions add groups
// through `htmlPreviewDevices` as { mode, presets, labels: { en, zh, ... } },
// optionally with badge, guard() and usable() (see extensions.js).
export function htmlPreviewDevices() {
  return [{ mode: HTML_DEVICE_PREVIEW_MODE.desktop, presets: DESKTOP_PRESETS },
    ...contributions("htmlPreviewDevices")];
}

export function presetsForHTMLDeviceMode(mode) {
  return htmlPreviewDevices().find(device => device.mode === mode)?.presets || [];
}

export function defaultPresetForHTMLDeviceMode(mode) {
  return presetsForHTMLDeviceMode(mode)[0] || DESKTOP_PRESETS[0];
}

export function matchingHTMLDevicePreset(mode, width, height) {
  return presetsForHTMLDeviceMode(mode).find(preset => (
    (preset.width === width && preset.height === height)
    || (preset.width === height && preset.height === width)
  ));
}

export function normalizeHTMLDevicePreviewSettings(value) {
  const modes = [HTML_DEVICE_PREVIEW_MODE.responsive,
    ...htmlPreviewDevices().filter(itemUsable).map(device => device.mode)];
  const mode = modes.includes(value?.mode)
    ? value.mode
    : DEFAULT_HTML_DEVICE_PREVIEW.mode;

  return {
    mode,
    width: clampViewportDimension(value?.width, DEFAULT_HTML_DEVICE_PREVIEW.width),
    height: clampViewportDimension(value?.height, DEFAULT_HTML_DEVICE_PREVIEW.height),
  };
}

export function readStoredHTMLDevicePreview(
  storage,
  key = HTML_DEVICE_PREVIEW_STORAGE_KEY
) {
  try {
    const rawValue = storage?.getItem?.(key);
    if (!rawValue) {
      return { ...DEFAULT_HTML_DEVICE_PREVIEW };
    }
    return normalizeHTMLDevicePreviewSettings(JSON.parse(rawValue));
  } catch {
    return { ...DEFAULT_HTML_DEVICE_PREVIEW };
  }
}

export function writeStoredHTMLDevicePreview(
  storage,
  settings,
  key = HTML_DEVICE_PREVIEW_STORAGE_KEY
) {
  try {
    storage?.setItem?.(key, JSON.stringify(normalizeHTMLDevicePreviewSettings(settings)));
  } catch {
    // Storage can be unavailable in restricted WebView contexts.
  }
}

export function fitHTMLViewportScale(
  availableWidth,
  availableHeight,
  viewportWidth,
  viewportHeight,
  gutter = 24
) {
  const usableWidth = Math.max(0, Number(availableWidth) - gutter * 2);
  const usableHeight = Math.max(0, Number(availableHeight) - gutter * 2);
  const width = clampViewportDimension(viewportWidth, DEFAULT_HTML_DEVICE_PREVIEW.width);
  const height = clampViewportDimension(viewportHeight, DEFAULT_HTML_DEVICE_PREVIEW.height);

  if (usableWidth === 0 || usableHeight === 0) {
    return 1;
  }

  return Math.min(1, usableWidth / width, usableHeight / height);
}

function clampViewportDimension(value, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(Math.max(Math.round(parsed), MIN_VIEWPORT_DIMENSION), MAX_VIEWPORT_DIMENSION);
}
