import assert from "node:assert/strict";
import test from "node:test";
import { resolveHTMLErrorPanelLocalization } from "./errorPanelLocalization.js";
import { resolveHTMLInspectionLocalization } from "./inspectionLocalization.js";
import { resolveHTMLLocatorLocalization } from "./locatorLocalization.js";
import { resolveHTMLOutlineLocalization } from "./outlineLocalization.js";
import { resolveHTMLQuickEditLocalization } from "./quickEditLocalization.js";

const APPLICATION_LANGUAGES = [
  "en", "zh-CN", "zh-TW", "de", "es", "fr", "it", "ja", "ko", "pt-BR", "ru", "sv",
];
const NON_ENGLISH_MENU_LANGUAGES = ["de", "es", "fr", "it", "ja", "ko", "pt-BR", "ru", "sv"];

const MENU_RESOLVERS = [
  [resolveHTMLQuickEditLocalization, ["menuAction", "menuDescription"]],
  [resolveHTMLOutlineLocalization, ["menuAction", "menuDescription"]],
  [resolveHTMLLocatorLocalization, ["menuAction", "menuDescription"]],
  [resolveHTMLErrorPanelLocalization, ["menuAction", "menuDescription"]],
];

test("provides complete HTML tool text for every application language", () => {
  for (const [resolve] of MENU_RESOLVERS) {
    const expectedShape = localizationShape(resolve("en"));
    for (const language of APPLICATION_LANGUAGES) {
      assert.deepEqual(localizationShape(resolve(language)), expectedShape, language);
    }
  }

  const expectedResourceShape = localizationShape(resourceText(resolveHTMLInspectionLocalization("en")));
  for (const language of APPLICATION_LANGUAGES) {
    const localization = resolveHTMLInspectionLocalization(language);
    assert.deepEqual(localizationShape(resourceText(localization)), expectedResourceShape, language);
  }
});

test("does not fall back to English for the other nine application languages", () => {
  for (const [resolve, fields] of MENU_RESOLVERS) {
    for (const field of fields) {
      const english = resolve("en")[field];
      for (const language of NON_ENGLISH_MENU_LANGUAGES) {
        assert.notEqual(resolve(language)[field], english, `${language}:${field}`);
      }
    }
  }

  const englishResources = resolveHTMLInspectionLocalization("en");
  const englishQuickEdit = resolveHTMLQuickEditLocalization("en");
  const englishOutline = resolveHTMLOutlineLocalization("en");
  const englishErrors = resolveHTMLErrorPanelLocalization("en");
  for (const language of NON_ENGLISH_MENU_LANGUAGES) {
    const resources = resolveHTMLInspectionLocalization(language);
    assert.notEqual(resources.resourceAction, englishResources.resourceAction, `${language}:resourceAction`);
    assert.notEqual(resources.resourceDescription, englishResources.resourceDescription, `${language}:resourceDescription`);

    const quickEdit = resolveHTMLQuickEditLocalization(language);
    assert.notEqual(quickEdit.back, englishQuickEdit.back, `${language}:quickEdit.back`);
    assert.notEqual(quickEdit.groups.wrap, englishQuickEdit.groups.wrap, `${language}:quickEdit.groups.wrap`);

    const outline = resolveHTMLOutlineLocalization(language);
    assert.notEqual(outline.empty, englishOutline.empty, `${language}:outline.empty`);

    const errors = resolveHTMLErrorPanelLocalization(language);
    assert.notEqual(errors.clear, englishErrors.clear, `${language}:errors.clear`);
  }
});

test("falls back to English for an unsupported interface language", () => {
  assert.equal(resolveHTMLQuickEditLocalization("ar").menuAction, "Quick edit");
  assert.equal(resolveHTMLOutlineLocalization("ar").menuAction, "HTML structure");
  assert.equal(resolveHTMLLocatorLocalization("ar").menuAction, "Preview and code location");
  assert.equal(resolveHTMLErrorPanelLocalization("ar").menuAction, "Preview errors");
  assert.equal(resolveHTMLInspectionLocalization("ar").resourceAction, "Inspect local resources");
});

function resourceText(localization) {
  return {
    resourceTitle: localization.resourceTitle,
    resourceNoFindings: localization.resourceNoFindings,
    resourceAction: localization.resourceAction,
    resourceDescription: localization.resourceDescription,
    resourceChecks: localization.resourceChecks,
  };
}

function localizationShape(value) {
  if (typeof value === "function") return "function";
  if (typeof value === "string") return value.length > 0 ? "string" : "empty";
  if (!value || typeof value !== "object") return typeof value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [key, localizationShape(child)])
  );
}
