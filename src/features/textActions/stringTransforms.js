// Pure text conversions behind the editor's right-click "Convert" menus.
// Each returns the converted string, or throws TextTransformError when the input cannot be converted.

export class TextTransformError extends Error {}

const WORD_PATTERN = /[\p{L}\p{N}]+/gu;
// An identifier-like run: letters, digits, "_" and "-". Everything else (spaces, punctuation) is kept as is.
const IDENTIFIER_PATTERN = /[\p{L}\p{N}_-]+/gu;

function splitIdentifierWords(identifier) {
  return identifier
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
    .split(/[\s_-]+/u)
    .filter(Boolean);
}

function capitalize(word) {
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

function mapIdentifiers(text, join) {
  return text.replace(IDENTIFIER_PATTERN, (identifier) => {
    const words = splitIdentifierWords(identifier);
    return words.length === 0 ? identifier : join(words);
  });
}

export const toUpperCase = (text) => text.toUpperCase();
export const toLowerCase = (text) => text.toLowerCase();
export const toTitleCase = (text) => text.replace(WORD_PATTERN, capitalize);
export const toCamelCase = (text) => mapIdentifiers(
  text,
  (words) => words[0].toLowerCase() + words.slice(1).map(capitalize).join("")
);
export const toSnakeCase = (text) => mapIdentifiers(text, (words) => words.join("_").toLowerCase());
export const toKebabCase = (text) => mapIdentifiers(text, (words) => words.join("-").toLowerCase());
export const toConstantCase = (text) => mapIdentifiers(text, (words) => words.join("_").toUpperCase());

// MARK: - Base64 (UTF-8)

export function base64Encode(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

export function base64Decode(text) {
  // Accept line-wrapped, URL-safe and unpadded input, which is how Base64 is usually pasted.
  let normalized = text.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (normalized.length === 0 || /[^A-Za-z0-9+/]/.test(normalized) || normalized.length % 4 === 1) {
    throw new TextTransformError("invalid base64");
  }
  normalized += "=".repeat((4 - (normalized.length % 4)) % 4);
  let binary;
  try {
    binary = atob(normalized);
  } catch {
    throw new TextTransformError("invalid base64");
  }
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new TextTransformError("decoded bytes are not UTF-8 text");
  }
}

// MARK: - URL

export const urlEncode = (text) => encodeURIComponent(text);

export function urlDecode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    throw new TextTransformError("invalid percent-encoding");
  }
}

// MARK: - HTML entities

const HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" };
const NAMED_ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ",
  copy: "©", reg: "®", trade: "™", hellip: "…", mdash: "—", ndash: "–",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", middot: "·", times: "×", divide: "÷", yen: "¥", euro: "€",
};

export const htmlEncode = (text) => text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);

export function htmlDecode(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, body) => {
    if (body[0] === "#") {
      const codePoint = body[1].toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return codePoint <= 0x10FFFF ? String.fromCodePoint(codePoint) : entity;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
  });
}

// MARK: - Unicode escapes

export function unicodeEscape(text) {
  let result = "";
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    result += code < 0x80 ? text[index] : `\\u${code.toString(16).padStart(4, "0")}`;
  }
  return result;
}

export function unicodeUnescape(text) {
  return text
    .replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (match, hex) => {
      const codePoint = parseInt(hex, 16);
      return codePoint <= 0x10FFFF ? String.fromCodePoint(codePoint) : match;
    })
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

// MARK: - JSON string

export const jsonEscape = (text) => JSON.stringify(text).slice(1, -1);

export function jsonUnescape(text) {
  const quoted = text.length >= 2 && text.startsWith("\"") && text.endsWith("\"") ? text : `"${text}"`;
  try {
    const value = JSON.parse(quoted);
    if (typeof value === "string") return value;
  } catch {
    // Fall through to the error below.
  }
  throw new TextTransformError("invalid JSON string");
}

// MARK: - Unix timestamp <-> date

const pad = (value, length = 2) => String(value).padStart(length, "0");

function formatLocalDate(date, includeMilliseconds) {
  const base = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return includeMilliseconds ? `${base}.${pad(date.getMilliseconds(), 3)}` : base;
}

// 10 digits are read as seconds and 13 as milliseconds; anything else is parsed as a local date.
export function convertTimestamp(text) {
  const trimmed = text.trim();
  if (/^\d{10}$/.test(trimmed)) {
    return formatLocalDate(new Date(Number(trimmed) * 1000), false);
  }
  if (/^\d{13}$/.test(trimmed)) {
    return formatLocalDate(new Date(Number(trimmed)), true);
  }
  const match = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/);
  if (match) {
    const [, year, month, day, hour = "0", minute = "0", second = "0", millis] = match;
    const date = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second),
      millis ? Number(millis.padEnd(3, "0")) : 0);
    // Date rolls values over (Feb 30 → Mar 1, 25:00 → next day); a real date reads back unchanged.
    const readBack = [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()];
    const parts = [year, month, day, hour, minute, second].map(Number);
    if (Number.isNaN(date.getTime()) || readBack.some((value, index) => value !== parts[index])) {
      throw new TextTransformError("invalid date");
    }
    return millis ? String(date.getTime()) : String(Math.floor(date.getTime() / 1000));
  }
  // ISO 8601 with an explicit zone, e.g. 2024-10-31T10:40:00Z. Date.parse also rolls over
  // (2024-02-30 → Mar 1), so the date and time fields are checked on their own first.
  const iso = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-](\d{2}):?(\d{2}))$/i);
  if (iso) {
    const [, year, month, day, hour, minute, second = "0", zoneHours = "0", zoneMinutes = "0"] = iso;
    const calendarDay = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    const isRealDay = calendarDay.getUTCFullYear() === Number(year)
      && calendarDay.getUTCMonth() === Number(month) - 1 && calendarDay.getUTCDate() === Number(day);
    const time = Date.parse(trimmed);
    if (isRealDay && Number(hour) < 24 && Number(minute) < 60 && Number(second) < 60
      && Number(zoneHours) < 24 && Number(zoneMinutes) < 60 && !Number.isNaN(time)) {
      return String(Math.floor(time / 1000));
    }
    throw new TextTransformError("invalid date");
  }
  throw new TextTransformError("not a timestamp or date");
}

// MARK: - UUID

export function generateUUID(cryptoObject = globalThis.crypto) {
  if (typeof cryptoObject?.randomUUID === "function") return cryptoObject.randomUUID();
  const bytes = new Uint8Array(16);
  cryptoObject.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
