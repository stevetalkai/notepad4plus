// Runs a right-click "Convert" command on the editor: replaces each selection, rewrites whole lines,
// inserts at each cursor, or copies a hash. Each run is one undo step.

import { md5, sha256 } from "./hashes.js";
import {
  joinLinesWithCommas,
  removeDuplicateLines,
  removeEmptyLines,
  reverseLines,
  sortLinesAscending,
  sortLinesDescending,
  trimTrailingWhitespace,
} from "./lineTransforms.js";
import {
  TextTransformError,
  base64Decode,
  base64Encode,
  convertTimestamp,
  generateUUID,
  htmlDecode,
  htmlEncode,
  jsonEscape,
  jsonUnescape,
  toCamelCase,
  toConstantCase,
  toKebabCase,
  toLowerCase,
  toSnakeCase,
  toTitleCase,
  toUpperCase,
  unicodeEscape,
  unicodeUnescape,
  urlDecode,
  urlEncode,
} from "./stringTransforms.js";

const selection = (run) => ({ kind: "selection", run });
const lines = (run) => ({ kind: "lines", run });

// Identifiers match `EditorTextTransform` raw values on the native side.
export const TEXT_TRANSFORMS = Object.freeze({
  upperCase: selection(toUpperCase),
  lowerCase: selection(toLowerCase),
  titleCase: selection(toTitleCase),
  camelCase: selection(toCamelCase),
  snakeCase: selection(toSnakeCase),
  kebabCase: selection(toKebabCase),
  constantCase: selection(toConstantCase),
  base64Encode: selection(base64Encode),
  base64Decode: selection(base64Decode),
  urlEncode: selection(urlEncode),
  urlDecode: selection(urlDecode),
  htmlEncode: selection(htmlEncode),
  htmlDecode: selection(htmlDecode),
  unicodeEscape: selection(unicodeEscape),
  unicodeUnescape: selection(unicodeUnescape),
  jsonEscape: selection(jsonEscape),
  jsonUnescape: selection(jsonUnescape),
  timestamp: selection(convertTimestamp),
  sortAscending: lines(sortLinesAscending),
  sortDescending: lines(sortLinesDescending),
  removeDuplicates: lines(removeDuplicateLines),
  removeEmptyLines: lines(removeEmptyLines),
  trimTrailingWhitespace: lines(trimTrailingWhitespace),
  reverseLines: lines(reverseLines),
  joinWithCommas: lines(joinLinesWithCommas),
  insertUUID: { kind: "insert", run: () => generateUUID() },
  copyMD5: { kind: "copy", run: md5 },
  copySHA256: { kind: "copy", run: sha256 },
});

// Conversions run synchronously on the page, so very large input would freeze the editor.
export const TEXT_TRANSFORM_MAX_CHARACTERS = 5_000_000;
export const TEXT_TRANSFORM_MAX_LINES = 200_000;

export const TextTransformFailure = Object.freeze({
  invalidInput: "invalidInput",
  readOnly: "readOnly",
  tooLarge: "tooLarge",
});

const isEmptySelection = (range) => range.startLineNumber === range.endLineNumber
  && range.startColumn === range.endColumn;

// A selection that ends at the start of a line does not include that line.
function lineSpan(range) {
  const endsAtLineStart = range.endColumn === 1 && range.endLineNumber > range.startLineNumber;
  return [range.startLineNumber, range.endLineNumber - (endsAtLineStart ? 1 : 0)];
}

function mergedLineSpans(model, ranges) {
  if (ranges.length === 0) {
    const lineCount = model.getLineCount();
    // Leave the empty line after a final newline in place, or sorting would move it to the top.
    const last = lineCount > 1 && model.getLineContent(lineCount) === "" ? lineCount - 1 : lineCount;
    return [[1, last]];
  }
  const spans = ranges.map(lineSpan).sort((a, b) => a[0] - b[0]);
  const merged = [spans[0]];
  for (const [start, end] of spans.slice(1)) {
    const previous = merged[merged.length - 1];
    if (start <= previous[1] + 1) previous[1] = Math.max(previous[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

// Monaco's TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges.
const NEVER_GROWS_WHEN_TYPING_AT_EDGES = 1;

const isBackward = (selection) => selection.positionLineNumber < selection.selectionStartLineNumber
  || (selection.positionLineNumber === selection.selectionStartLineNumber
    && selection.positionColumn < selection.selectionStartColumn);

function selectionOver(range, backward = false) {
  const [anchorLine, anchorColumn, lineNumber, column] = backward
    ? [range.endLineNumber, range.endColumn, range.startLineNumber, range.startColumn]
    : [range.startLineNumber, range.startColumn, range.endLineNumber, range.endColumn];
  return {
    selectionStartLineNumber: anchorLine,
    selectionStartColumn: anchorColumn,
    positionLineNumber: lineNumber,
    positionColumn: column,
  };
}

const caretAt = (lineNumber, column) => selectionOver({
  startLineNumber: lineNumber, startColumn: column, endLineNumber: lineNumber, endColumn: column,
});

function lineBlockEdit(model, transform, start, end) {
  const content = Array.from({ length: end - start + 1 }, (_, index) => model.getLineContent(start + index));
  const result = transform.run(content);
  const endColumn = model.getLineMaxColumn(end);
  if (result.length > 0) {
    return { range: { startLineNumber: start, startColumn: 1, endLineNumber: end, endColumn }, text: result.join(model.getEOL()) };
  }
  // Every line went away: take a line break with them, or an empty line would be left behind.
  if (end < model.getLineCount()) {
    return { range: { startLineNumber: start, startColumn: 1, endLineNumber: end + 1, endColumn: 1 }, text: "", removesLines: true };
  }
  if (start > 1) {
    const previousEnd = model.getLineMaxColumn(start - 1);
    return { range: { startLineNumber: start - 1, startColumn: previousEnd, endLineNumber: end, endColumn }, text: "", removesLines: true };
  }
  return { range: { startLineNumber: start, startColumn: 1, endLineNumber: end, endColumn }, text: "", removesLines: true };
}

// Each edit may carry `selection`: how to select its new text, or nothing for line blocks that went away.
function buildEdits(model, transform, selections) {
  if (transform.kind === "insert") {
    return selections.map((range) => ({ range, text: transform.run(), forceMoveMarkers: true, caretAfter: true }));
  }
  const selected = selections.filter((range) => !isEmptySelection(range));
  if (transform.kind === "lines") {
    return mergedLineSpans(model, selected).map(([start, end]) => {
      const edit = lineBlockEdit(model, transform, start, end);
      // Without a selection the whole document changed; leave the cursors where they were.
      return { ...edit, selectsResult: selected.length > 0 && !edit.removesLines };
    });
  }
  return selected.map((selection) => ({
    range: selection,
    text: transform.run(model.getValueInRange(selection)),
    selectsResult: true,
    backward: isBackward(selection),
  }));
}

// Converted text stays selected (in its original direction) so it can be converted again or copied;
// plain cursors keep their place in the text.
function trackCursorState(model, edits, selections) {
  const cursors = selections.filter(isEmptySelection);
  const tracked = model.deltaDecorations([], cursors.map((range) => ({
    range, options: { stickiness: NEVER_GROWS_WHEN_TYPING_AT_EDGES },
  })));
  const compute = (inverse) => {
    const result = [];
    edits.forEach((edit, index) => {
      const range = inverse[index]?.range;
      if (!range) return;
      if (edit.caretAfter) result.push(caretAt(range.endLineNumber, range.endColumn));
      else if (edit.selectsResult) result.push(selectionOver(range, edit.backward));
    });
    if (!edits.some((edit) => edit.caretAfter)) {
      for (const id of tracked) {
        const range = model.getDecorationRange(id);
        if (range) result.push(caretAt(range.startLineNumber, range.startColumn));
      }
    }
    if (result.length === 0) {
      const first = inverse[0]?.range;
      if (first) result.push(caretAt(first.startLineNumber, first.startColumn));
    }
    return result;
  };
  return { compute, dispose: () => model.deltaDecorations(tracked, []) };
}

const valueLength = (model, range) => model.getValueLengthInRange?.(range) ?? model.getValueInRange(range).length;

// The text a transform reads: each selection, or the whole lines it rewrites.
function inputRanges(model, transform, selections) {
  const selected = selections.filter((range) => !isEmptySelection(range));
  if (transform.kind !== "lines") return selected;
  return mergedLineSpans(model, selected).map(([start, end]) => ({
    startLineNumber: start, startColumn: 1, endLineNumber: end, endColumn: model.getLineMaxColumn(end),
  }));
}

function isTooLarge(model, ranges) {
  const lines = ranges.reduce((sum, range) => sum + range.endLineNumber - range.startLineNumber + 1, 0);
  const characters = ranges.reduce((sum, range) => sum + valueLength(model, range), 0);
  return lines > TEXT_TRANSFORM_MAX_LINES || characters > TEXT_TRANSFORM_MAX_CHARACTERS;
}

export function transformKind(transformID) {
  return TEXT_TRANSFORMS[transformID]?.kind ?? null;
}

/**
 * Applies `transformID` to `editor`. Returns "applied", "unchanged", "copied" or "failed";
 * failures are reported to native so it can explain them, and leave the text untouched.
 */
export function applyTextTransform(editor, transformID, { postToNative }) {
  const transform = TEXT_TRANSFORMS[transformID];
  const model = editor?.getModel();
  if (!transform || !model) return "unchanged";
  const selections = editor.getSelections() ?? [];
  const fail = (reason) => {
    postToNative("textTransformFailed", { transform: transformID, reason });
    return "failed";
  };
  // Monaco silently ignores edits to a read-only editor; say why nothing happened instead.
  if (transform.kind !== "copy" && editor.getRawOptions?.().readOnly === true) {
    return fail(TextTransformFailure.readOnly);
  }
  if (transform.kind !== "insert" && isTooLarge(model, inputRanges(model, transform, selections))) {
    return fail(TextTransformFailure.tooLarge);
  }

  try {
    if (transform.kind === "copy") {
      const text = selections.filter((range) => !isEmptySelection(range))
        .map((range) => model.getValueInRange(range)).join("\n");
      if (!text) return "unchanged";
      postToNative("writeClipboard", { text: transform.run(text), showCopiedToast: true });
      return "copied";
    }

    const edits = buildEdits(model, transform, selections);
    // Unchanged pieces are still rewritten with the same text so every selection is kept.
    if (!edits.some((edit) => edit.text !== model.getValueInRange(edit.range))) {
      // e.g. snake_case on text that already is, or has no letters to convert: say so instead of doing nothing.
      postToNative("textTransformUnchanged", { transform: transformID });
      return "unchanged";
    }
    const cursorState = trackCursorState(model, edits, selections);
    editor.pushUndoStop();
    editor.executeEdits(
      "textTransform",
      edits.map(({ range, text, forceMoveMarkers }) => ({ range, text, forceMoveMarkers })),
      cursorState.compute
    );
    editor.pushUndoStop();
    cursorState.dispose();
    return "applied";
  } catch (error) {
    if (!(error instanceof TextTransformError)) throw error;
    return fail(TextTransformFailure.invalidInput);
  }
}
