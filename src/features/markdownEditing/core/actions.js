// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/markdown/actions.js.
// Public API preserved; the original 974-line module is split by edit responsibility.
import {
  applyLineRange,
  convertLineRangeToList,
  lineRangeForAction,
  setFenceLanguage,
  setHeadingDepth,
  toggleQuote,
  toggleTaskMarker,
} from "./lineActions.js";
import { toggleInlineWrapper } from "./inlineActions.js";
import { editMarkdownLink, insertMarkdownLink } from "./linkActions.js";
import { insertMarkdownCodeBlock, insertThematicBreak } from "./blockInsertion.js";
import { formatMarkdownTable, insertMarkdownTable, resizeMarkdownTable } from "./tableActions.js";

export { actionsForMarkdownBlock, markdownMarkerForBlock } from "./actionCatalog.js";
export { markdownLinkAtColumn } from "./linkActions.js";
export { markdownTableDimensionsForBlock } from "./tableActions.js";

export function applyMarkdownActionToText(source, block, actionID, options = {}) {
  if (actionID === "inline.bold") {
    return toggleInlineWrapper(source, options, "**");
  }
  if (actionID === "inline.italic") {
    return toggleInlineWrapper(source, options, "*");
  }
  if (actionID === "link.insert") {
    return insertMarkdownLink(source, options);
  }
  if (actionID === "link.edit") {
    return editMarkdownLink(source, options);
  }

  const lines = String(source || "").split(/\r?\n/u);
  const eol = String(source || "").includes("\r\n") ? "\r\n" : "\n";
  const updated = applyMarkdownActionToLines(lines, block, actionID, options);
  return updated ? lines.join(eol) : source;
}

export function applyMarkdownActionToLines(lines, block, actionID, options = {}) {
  if (!Array.isArray(lines) || !block || !Number.isInteger(block.startLine)) {
    return false;
  }

  const index = block.startLine - 1;
  if (index < 0 || index >= lines.length) {
    return false;
  }

  if (actionID.startsWith("heading.set.")) {
    const depth = Number(actionID.split(".").at(-1));
    return applyLineRange(
      lines,
      block,
      options,
      (lineIndex) => setHeadingDepth(lines, lineIndex, depth),
      { includeSingleBlankLine: true }
    );
  }
  if (actionID === "heading.up") {
    return applyLineRange(lines, block, options, (lineIndex) => setHeadingDepth(lines, lineIndex, Math.max(1, Number(block.depth || 1) - 1)));
  }
  if (actionID === "heading.down") {
    return applyLineRange(lines, block, options, (lineIndex) => setHeadingDepth(lines, lineIndex, Math.min(6, Number(block.depth || 1) + 1)));
  }
  if (actionID === "task.toggle") {
    return toggleTaskMarker(lines, index);
  }
  if (actionID === "quote.toggle") {
    return toggleQuote(lines, lineRangeForAction(lines, block, options));
  }
  if (actionID === "list.unordered") {
    return convertLineRangeToList(lines, lineRangeForAction(lines, block, options), "unordered");
  }
  if (actionID === "list.ordered") {
    return convertLineRangeToList(lines, lineRangeForAction(lines, block, options), "ordered");
  }
  if (actionID === "list.task") {
    return convertLineRangeToList(lines, lineRangeForAction(lines, block, options), "task");
  }
  if (actionID === "table.insert") {
    return insertMarkdownTable(lines, block, options);
  }
  if (actionID === "table.resize") {
    return resizeMarkdownTable(lines, block, options);
  }
  if (actionID === "code.insertBlock") {
    return insertMarkdownCodeBlock(lines, block, options);
  }
  if (actionID === "thematicBreak.insert") {
    return insertThematicBreak(lines, block, options);
  }
  if (actionID === "table.format") {
    return formatMarkdownTable(lines, block);
  }
  if (actionID.startsWith("code.language.")) {
    return setFenceLanguage(lines, index, actionID.split(".").at(-1) || options.language || "");
  }

  return false;
}
