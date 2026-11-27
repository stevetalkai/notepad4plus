// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/markdown/quickActions.js.
// Original quick action and selection menu predicates; uses the existing Markdown parser.
import { buildMarkdownIndex, findMarkdownBlockAtLine } from "../../markdownPreview/core/astIndex.js";
import {
  actionsForMarkdownBlock,
  markdownLinkAtColumn,
  markdownMarkerForBlock,
} from "./actions.js";

const QUICK_ACTION_IDS_BY_BLOCK_TYPE = {
  table: "table.resize",
  image: "image.edit",
};
const SELECTION_PRIORITY_BLOCK_TYPES = new Set(["table", "image"]);
const INLINE_SELECTION_ACTION_IDS = [
  "inline.bold",
  "inline.italic",
  "link.insert",
];
const BLOCK_SELECTION_ACTION_IDS = [
  "heading.set.1",
  "heading.set.2",
  "heading.set.3",
  "quote.toggle",
  "list.unordered",
  "list.ordered",
  "list.task",
  "inline.bold",
  "inline.italic",
];
const COMPACT_ACTION_LABELS = {
  "inline.bold": "B",
  "inline.italic": "I",
  "link.insert": "LINK",
  "heading.set.1": "H1",
  "heading.set.2": "H2",
  "heading.set.3": "H3",
  "quote.toggle": ">",
  "list.unordered": "-",
  "list.ordered": "1.",
  "list.task": "[ ]",
};

export function markdownQuickActionForPosition({
  source = "",
  lineText,
  blocks,
  line,
  column,
  languages,
} = {}) {
  const lineNumber = Number(line);
  if (!Number.isInteger(lineNumber) || lineNumber < 1) {
    return null;
  }

  const text = String(source || "");
  const lines = text.split(/\r?\n/u);
  const resolvedLineText = typeof lineText === "string"
    ? lineText
    : lines[lineNumber - 1] || "";
  const availableBlocks = Array.isArray(blocks)
    ? blocks
    : buildMarkdownIndex(text).blocks;
  const block = findMarkdownBlockAtLine(availableBlocks, lineNumber);
  if (!block) {
    return null;
  }

  const actionID = quickActionIDForContext(block, resolvedLineText, column);
  if (!actionID) {
    return null;
  }

  const action = actionsForMarkdownBlock(block, resolvedLineText, { column, languages })
    .find((candidate) => candidate.id === actionID);
  if (!action) {
    return null;
  }

  return {
    ...action,
    block,
    line: lineNumber,
    column,
    marker: markdownMarkerForBlock(block) || markerForAction(actionID),
  };
}

export function markdownSelectionMenuForSelection({
  source = "",
  blocks,
  selection,
  languages,
} = {}) {
  const normalizedSelection = normalizeSelection(selection);
  if (!normalizedSelection) {
    return null;
  }

  const text = String(source || "");
  const lines = text.split(/\r?\n/u);
  const availableBlocks = Array.isArray(blocks)
    ? blocks
    : buildMarkdownIndex(text).blocks;
  if (
    selectionIntersectsPriorityBlock(availableBlocks, normalizedSelection) ||
    selectionTouchesMarkdownLink(lines, normalizedSelection)
  ) {
    return null;
  }

  const block = findMarkdownBlockAtLine(availableBlocks, normalizedSelection.startLine);
  if (!block) {
    return null;
  }

  const lineText = lines[normalizedSelection.startLine - 1] || "";
  const isWholeLineSelection = selectionCoversWholeLines(lines, normalizedSelection);
  const actionIDs = isWholeLineSelection ? BLOCK_SELECTION_ACTION_IDS : INLINE_SELECTION_ACTION_IDS;
  const actions = actionsForMarkdownBlock(block, lineText, {
    column: normalizedSelection.startColumn,
    languages,
  })
    .filter((action) => actionIDs.includes(action.id))
    .sort((left, right) => actionIDs.indexOf(left.id) - actionIDs.indexOf(right.id))
    .map((action) => ({
      ...action,
      compactLabel: COMPACT_ACTION_LABELS[action.id] || action.label,
    }));
  if (actions.length === 0) {
    return null;
  }

  return {
    kind: isWholeLineSelection ? "block" : "inline",
    line: normalizedSelection.startLine,
    column: normalizedSelection.startColumn,
    block,
    actions,
  };
}

function quickActionIDForContext(block, lineText, column) {
  const blockActionID = QUICK_ACTION_IDS_BY_BLOCK_TYPE[block?.type];
  if (blockActionID) {
    return blockActionID;
  }

  if (markdownLinkAtColumn(lineText, column)) {
    return "link.edit";
  }

  return "";
}

function markerForAction(actionID) {
  if (actionID === "link.edit") {
    return "LINK";
  }
  return "MD";
}

function normalizeSelection(selection) {
  if (!selection || typeof selection.isEmpty === "function" && selection.isEmpty()) {
    return null;
  }

  const startLine = Number(selection.startLineNumber);
  const startColumn = Number(selection.startColumn);
  const endLine = Number(selection.endLineNumber);
  const endColumn = Number(selection.endColumn);
  if (
    !Number.isInteger(startLine) ||
    !Number.isInteger(startColumn) ||
    !Number.isInteger(endLine) ||
    !Number.isInteger(endColumn)
  ) {
    return null;
  }

  if (startLine === endLine && startColumn === endColumn) {
    return null;
  }

  return {
    startLine,
    startColumn,
    endLine,
    endColumn,
  };
}

function selectionIntersectsPriorityBlock(blocks, selection) {
  return Array.isArray(blocks) && blocks.some((block) => (
    SELECTION_PRIORITY_BLOCK_TYPES.has(block?.type) &&
      block.startLine <= selection.endLine &&
      block.endLine >= selection.startLine
  ));
}

function selectionTouchesMarkdownLink(lines, selection) {
  if (selection.startLine !== selection.endLine) {
    return false;
  }

  const lineText = lines[selection.startLine - 1] || "";
  const lastSelectedColumn = Math.max(selection.startColumn, selection.endColumn - 1);
  return Boolean(
    markdownLinkAtColumn(lineText, selection.startColumn) ||
      markdownLinkAtColumn(lineText, lastSelectedColumn)
  );
}

function selectionCoversWholeLines(lines, selection) {
  if (selection.startColumn > 1) {
    return false;
  }

  const effectiveEndLine = selection.endColumn === 1 && selection.endLine > selection.startLine
    ? selection.endLine - 1
    : selection.endLine;
  const effectiveEndColumn = effectiveEndLine === selection.endLine
    ? selection.endColumn
    : (lines[effectiveEndLine - 1] || "").length + 1;
  const endLineText = lines[effectiveEndLine - 1] || "";
  return effectiveEndColumn >= endLineText.length + 1;
}
