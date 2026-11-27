// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/markdown/actions.js.
// Original block action IDs, labels and checked state; text editing lives in separate modules.
import { localizeMarkdownActions } from "./actionLocalization.js";
import { markdownLinkAtColumn } from "./linkActions.js";
import { taskMarkerRange } from "./lineActions.js";

const DEFAULT_LOCALIZATION = {
  "inline.bold": "Bold",
  "inline.italic": "Italic",
  "link.insert": "Insert Link...",
  "link.edit": "Edit Link...",
  "quote.toggle": "Toggle Quote",
  "list.unordered": "Make Unordered List",
  "list.ordered": "Make Ordered List",
  "list.task": "Make Task List",
  "table.insert": "Insert Table",
  "table.resize": "Resize Table...",
  "code.insertBlock": "Insert Code Block",
  "thematicBreak.insert": "Insert Divider",
  "image.insert": "Insert Image...",
  "image.insertHosted": "Insert Hosted Image Link...",
  "image.uploadLocal": "Upload and Replace Local Images via PicGo...",
  "image.restoreLocal": "Replace with Local Source Image",
  "image.edit": "Edit Image...",
  "ai.humanize": "Humanize...",
  "document.inspect": "Inspect Markdown...",
  "document.exportDocx": "Export as DOCX...",
  "image.cleanupUnused": "Clean Unused Images...",
  "heading.up": "Promote Heading",
  "heading.down": "Demote Heading",
  "task.toggle": "Toggle Task State",
  "table.format": "Format Table",
  "code.language.markdown": "Set language to markdown",
  "code.language.javascript": "Set language to javascript",
  "code.language.swift": "Set language to swift",
  "code.language.mermaid": "Set language to mermaid",
};

const CODE_LANGUAGE_IDS = [
  "plaintext",
  "markdown",
  "javascript",
  "typescript",
  "json",
  "html",
  "css",
  "bash",
  "python",
  "swift",
  "sql",
  "mermaid",
];

const CODE_LANGUAGE_ACTION_IDS = CODE_LANGUAGE_IDS.map((languageID) => `code.language.${languageID}`);

function action(id) {
  return {
    id,
    label: defaultActionLabel(id),
  };
}

function defaultActionLabel(id) {
  if (DEFAULT_LOCALIZATION[id]) {
    return DEFAULT_LOCALIZATION[id];
  }
  const codeLanguage = codeLanguageFromActionID(id);
  return codeLanguage ? `Set language to ${codeLanguage}` : "";
}

function codeLanguageFromActionID(id) {
  return String(id || "").startsWith("code.language.")
    ? String(id).slice("code.language.".length)
    : "";
}

const HEADING_ACTIONS = [
  { id: "heading.set.1", label: "H1", marker: "H1" },
  { id: "heading.set.2", label: "H2", marker: "H2" },
  { id: "heading.set.3", label: "H3", marker: "H3" },
  { id: "heading.set.4", label: "H4", marker: "H4" },
  { id: "heading.set.5", label: "H5", marker: "H5" },
  { id: "heading.set.6", label: "H6", marker: "H6" },
];

const CLEANUP_UNUSED_IMAGES_ACTION = action("image.cleanupUnused");
const AI_HUMANIZE_ACTION = action("ai.humanize");
const INSPECT_MARKDOWN_ACTION = action("document.inspect");
const EXPORT_DOCX_ACTION = action("document.exportDocx");
const EDIT_IMAGE_ACTION = action("image.edit");
const RESTORE_LOCAL_IMAGE_ACTION = action("image.restoreLocal");

export function markdownMarkerForBlock(block) {
  if (!block) return "";
  if (block.type === "heading") return `H${block.depth || 1}`;
  if (block.type === "empty") return "INS";
  if (block.type === "image") return "IMG";
  if (block.type === "table") return "TBL";
  if (block.type === "mermaid") return "MRM";
  if (block.type === "math") return "MATH";
  if (block.type === "code") return block.language ? block.language.slice(0, 5).toUpperCase() : "CODE";
  if (block.type === "list") return "LIST";
  if (block.type === "blockquote") return "QUOTE";
  if (block.type === "link") return "LINK";
  return "";
}

export function actionsForMarkdownBlock(block, lineText = "", options = {}) {
  if (!block) return [];

  const blockActions = [
    action("inline.bold"),
    action("inline.italic"),
    action("link.insert"),
    ...(markdownLinkAtColumn(lineText, options.column) ? [action("link.edit")] : []),
    action("quote.toggle"),
    action("list.unordered"),
    action("list.ordered"),
    action("list.task"),
    action("table.insert"),
    action("code.insertBlock"),
    action("thematicBreak.insert"),
    action("image.insert"),
    action("image.insertHosted"),
    action("image.uploadLocal"),
    AI_HUMANIZE_ACTION,
    INSPECT_MARKDOWN_ACTION,
    EXPORT_DOCX_ACTION,
    CLEANUP_UNUSED_IMAGES_ACTION,
  ];

  const headingActions = HEADING_ACTIONS.map((action) => ({
    ...action,
    checked: Number(block.depth) === Number(action.id.split(".").at(-1)),
  }));

  switch (block.type) {
    case "heading":
      return localizeMarkdownActions([
        ...headingActions,
        action("heading.up"),
        action("heading.down"),
        ...blockActions,
      ], options.languages);
    case "list":
      return localizeMarkdownActions([
        ...headingActions,
        ...blockActions,
        ...(taskMarkerRange(lineText)
        ? [action("task.toggle")]
        : []),
      ], options.languages);
    case "table":
      return localizeMarkdownActions([
        ...headingActions,
        ...blockActions,
        action("table.resize"),
        action("table.format"),
      ], options.languages);
    case "image":
      return localizeMarkdownActions([
        EDIT_IMAGE_ACTION,
        ...(isRemoteHTTPURL(block.url) ? [RESTORE_LOCAL_IMAGE_ACTION] : []),
        ...blockActions,
      ], options.languages);
    case "code":
    case "mermaid":
      return localizeMarkdownActions([
        ...CODE_LANGUAGE_ACTION_IDS.map((actionID) => action(actionID)),
        INSPECT_MARKDOWN_ACTION,
        CLEANUP_UNUSED_IMAGES_ACTION,
      ], options.languages);
    default:
      return localizeMarkdownActions([
        ...headingActions,
        ...blockActions,
      ], options.languages);
  }
}

function isRemoteHTTPURL(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
