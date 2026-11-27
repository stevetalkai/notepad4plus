// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/linkedTagEditing.js.
import { scanHTMLTags } from "./diagnostics.js";

const STORAGE_KEY = "notepad.html.linkedTagEditing.enabled";

const VOID_ELEMENTS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
  "meta", "param", "source", "track", "wbr",
]);

export function readStoredHTMLLinkedTagEditing(storage) {
  try {
    const stored = storage?.getItem?.(STORAGE_KEY);
    return stored === null || stored === undefined ? true : stored !== "false";
  } catch {
    return true;
  }
}

export function writeStoredHTMLLinkedTagEditing(storage, enabled) {
  try {
    storage?.setItem?.(STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // The editor still works when browser storage is unavailable.
  }
}

// Match in the document BEFORE the edit. Never guess a pair from two names
// that already disagree, or from incomplete/implicitly closed markup.
export function repairForEditedHTMLTag(source, change) {
  const text = String(source || "");
  const offset = change?.rangeOffset;
  const length = change?.rangeLength;
  if (!Number.isInteger(offset) || !Number.isInteger(length) || length < 0) return null;
  const parsedTokens = scanHTMLTags(text);
  const target = parsedTokens.find(token => (
    !token.isUnterminated
      && offset >= token.nameStart
      && offset + length <= token.nameEnd
  ));
  if (!target || target.isSelfClosing || VOID_ELEMENTS.has(target.name)) {
    return null;
  }

  const replacement = String(change.text || "");
  const name = text.slice(target.nameStart, offset)
    + replacement + text.slice(offset + length, target.nameEnd);
  if (!/^[A-Za-z][A-Za-z0-9:_-]*$/u.test(name) || VOID_ELEMENTS.has(name.toLowerCase())) return null;
  const stack = [];
  let counterpart = null;
  for (const token of parsedTokens) {
    if (token.isUnterminated) return null;
    if (token.isSelfClosing || VOID_ELEMENTS.has(token.name)) {
      continue;
    }
    if (!token.isClosing) {
      stack.push(token);
      continue;
    }

    const opening = stack.pop();
    if (!opening || opening.name !== token.name) return null;
    if (opening === target) counterpart = token;
    if (token === target) counterpart = opening;
  }
  if (stack.length || !counterpart || text.slice(counterpart.nameStart, counterpart.nameEnd) === name) return null;
  const shift = counterpart.nameStart > offset ? replacement.length - length : 0;
  return {
    startOffset: counterpart.nameStart + shift,
    endOffset: counterpart.nameEnd + shift,
    text: name,
  };
}
