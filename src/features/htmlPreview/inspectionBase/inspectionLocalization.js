import { JAPANESE, KOREAN, RUSSIAN } from "./inspectionLocales/asia.js";
import { ENGLISH, SIMPLIFIED_CHINESE, TRADITIONAL_CHINESE } from "./inspectionLocales/enZh.js";
import {
  FRENCH,
  GERMAN,
  ITALIAN,
  PORTUGUESE,
  SPANISH,
  SWEDISH,
} from "./inspectionLocales/europe.js";

export const INSPECTION_LOCALIZATIONS = Object.freeze({
  en: ENGLISH,
  zh: SIMPLIFIED_CHINESE,
  "zh-hans": SIMPLIFIED_CHINESE,
  "zh-hant": TRADITIONAL_CHINESE,
  de: GERMAN,
  es: SPANISH,
  fr: FRENCH,
  it: ITALIAN,
  ja: JAPANESE,
  ko: KOREAN,
  pt: PORTUGUESE,
  ru: RUSSIAN,
  sv: SWEDISH,
});

export function resolveInspectionLocalization(languages = browserLanguages()) {
  for (const candidate of languageCandidates(languages)) {
    const localization = INSPECTION_LOCALIZATIONS[candidate];
    if (localization) {
      return localization;
    }
  }
  return ENGLISH;
}

export function inspectionIssueMessage(issue, localization) {
  const formatter = localization.issueMessages?.[issue.code]
    || ENGLISH.issueMessages[issue.code];
  return formatter
    ? formatter(issue.values || {})
    : issue.code;
}

export function inspectionNoteMessage(result, localization) {
  if (!result?.noteCode) {
    return "";
  }
  const formatter = localization.notes?.[result.noteCode]
    || ENGLISH.notes[result.noteCode];
  if (typeof formatter === "function") {
    return formatter(result.noteValues || {});
  }
  return formatter || result.noteCode;
}

function browserLanguages() {
  const nav = globalThis.navigator;
  return Array.isArray(nav?.languages) && nav.languages.length > 0
    ? nav.languages
    : nav?.language || "en";
}

function languageCandidates(languages) {
  const values = Array.isArray(languages) ? languages : [languages];
  const candidates = [];

  for (const value of values) {
    const normalized = String(value || "").trim().toLowerCase().replace(/_/gu, "-");
    if (!normalized) {
      continue;
    }

    candidates.push(normalized);
    if (normalized.startsWith("zh-cn") || normalized.startsWith("zh-sg")) {
      candidates.push("zh-hans");
    } else if (
      normalized.startsWith("zh-tw")
      || normalized.startsWith("zh-hk")
      || normalized.startsWith("zh-mo")
    ) {
      candidates.push("zh-hant");
    }

    const base = normalized.split("-")[0];
    if (base && base !== normalized) {
      candidates.push(base);
    }
  }
  return candidates;
}
