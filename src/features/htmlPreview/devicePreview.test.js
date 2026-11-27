import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_HTML_DEVICE_PREVIEW,
  HTML_DEVICE_PREVIEW_MODE,
  defaultPresetForHTMLDeviceMode,
  fitHTMLViewportScale,
  htmlPreviewDevices,
  matchingHTMLDevicePreset,
  normalizeHTMLDevicePreviewSettings,
  readStoredHTMLDevicePreview,
  writeStoredHTMLDevicePreview,
} from "./devicePreview.js";

test("uses responsive preview by default", () => {
  assert.deepEqual(
    readStoredHTMLDevicePreview(undefined),
    DEFAULT_HTML_DEVICE_PREVIEW
  );
});

test("provides the common desktop sizes and no other device groups without extensions", () => {
  assert.deepEqual(defaultPresetForHTMLDeviceMode(HTML_DEVICE_PREVIEW_MODE.desktop), {
    id: "desktop-1440",
    label: "1440 × 900",
    width: 1440,
    height: 900,
  });
  assert.deepEqual(htmlPreviewDevices().map(device => device.mode), ["desktop"]);
});

test("recognizes the same preset after rotating it", () => {
  const preset = matchingHTMLDevicePreset(HTML_DEVICE_PREVIEW_MODE.desktop, 900, 1440);
  assert.equal(preset?.id, "desktop-1440");
});

test("a stored device group that this app does not have falls back to responsive", () => {
  assert.equal(normalizeHTMLDevicePreviewSettings({ mode: "phone", width: 390, height: 844 }).mode,
    HTML_DEVICE_PREVIEW_MODE.responsive);
});

test("normalizes malformed and out-of-range stored settings", () => {
  assert.deepEqual(normalizeHTMLDevicePreviewSettings({
    mode: "watch",
    width: 30,
    height: 99999,
  }), {
    mode: HTML_DEVICE_PREVIEW_MODE.responsive,
    width: 240,
    height: 5120,
  });
});

test("scales a fixed viewport down without enlarging it", () => {
  assert.equal(fitHTMLViewportScale(1488, 948, 1440, 900), 1);
  assert.equal(fitHTMLViewportScale(768, 498, 1440, 900), 0.5);
  assert.equal(fitHTMLViewportScale(1000, 1400, 390, 844), 1);
});

test("stores and restores device preview settings", () => {
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) || null,
    setItem: (key, value) => values.set(key, value),
  };
  const settings = { mode: HTML_DEVICE_PREVIEW_MODE.desktop, width: 1366, height: 768 };

  writeStoredHTMLDevicePreview(storage, settings);

  assert.deepEqual(readStoredHTMLDevicePreview(storage), settings);
});
