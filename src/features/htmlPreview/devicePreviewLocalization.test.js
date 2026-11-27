import test from "node:test";
import assert from "node:assert/strict";
import { resolveHTMLDeviceLabel, resolveHTMLDevicePreviewLocalization } from "./devicePreviewLocalization.js";

test("localizes device preview controls in Simplified Chinese", () => {
  const localization = resolveHTMLDevicePreviewLocalization(["zh-CN"]);

  assert.equal(localization.responsive, "自适应");
  assert.equal(localization.desktop, "桌面");
});

test("names an extension's device group with the same language fallback", () => {
  const labels = { en: "Watch", zh: "手表", "zh-hant": "手錶" };
  assert.equal(resolveHTMLDeviceLabel(labels, ["zh-CN"]), "手表");
  assert.equal(resolveHTMLDeviceLabel(labels, ["zh-TW"]), "手錶");
  assert.equal(resolveHTMLDeviceLabel(labels, ["sv-SE"]), "Watch");
});

test("localizes Traditional Chinese and falls back to English", () => {
  assert.equal(resolveHTMLDevicePreviewLocalization(["zh-TW"]).custom, "自訂");
  assert.equal(resolveHTMLDevicePreviewLocalization(["xx-YY"]).desktop, "Desktop");
});

test("provides complete device preview text for every application language", () => {
  const languages = ["en", "zh-CN", "zh-TW", "de", "es", "fr", "it", "ja", "ko", "pt-BR", "ru", "sv"];
  const expectedFields = Object.keys(resolveHTMLDevicePreviewLocalization(["en"])).sort();

  for (const language of languages) {
    const localization = resolveHTMLDevicePreviewLocalization([language]);
    assert.deepEqual(Object.keys(localization).sort(), expectedFields, language);
    assert.ok(localization.previewDevice.length > 0, language);
    assert.ok(localization.rotate.length > 0, language);
  }
});
