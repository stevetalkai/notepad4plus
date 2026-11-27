export function columnBlockClipboardPayload(selections, model, context = {}) {
  const columnSelections = normalizeColumnBlockSelections(selections, model, context);
  if (!columnSelections || !model || typeof model.getValueInRange !== "function") {
    return null;
  }

  const lines = columnSelections.map((selection) => model.getValueInRange(selection));
  const text = lines.join("\n");
  if (lines.every((line) => line.length === 0)) {
    return null;
  }

  return {
    text,
    columnBlockLineCount: lines.length,
  };
}

export function buildPasteEdits(selections, text, context = {}) {
  if (!Array.isArray(selections) || typeof text !== "string") {
    return [];
  }

  const columnBlockEdits = buildColumnBlockPasteEdits(selections, text, context);
  if (columnBlockEdits) {
    return columnBlockEdits;
  }

  return selections.map((selection) => ({
    range: selection,
    text,
    forceMoveMarkers: true,
  }));
}

function normalizeColumnBlockSelections(selections, model, context) {
  if (!Array.isArray(selections) || selections.length <= 1) {
    return null;
  }

  const sorted = [...selections].sort((left, right) =>
    left.startLineNumber - right.startLineNumber ||
    left.startColumn - right.startColumn
  );
  const first = sorted[0];
  const allowClippedRows = context.isColumnSelectionMode === true &&
    typeof model?.getLineMaxColumn === "function";
  let startColumn = first?.startColumn;
  let endColumn = first?.endColumn;
  for (const selection of sorted) {
    if (!Number.isInteger(selection?.startColumn) || !Number.isInteger(selection?.endColumn) ||
      selection.startColumn < 1 || selection.endColumn < selection.startColumn) return null;
    if (allowClippedRows) {
      startColumn = Math.max(startColumn, selection.startColumn);
      endColumn = Math.max(endColumn, selection.endColumn);
    }
  }
  if (startColumn === endColumn) {
    return null;
  }

  for (let index = 0; index < sorted.length; index += 1) {
    const selection = sorted[index];
    // A rectangular drag stops at each short row's actual end. Only accept
    // these clipped edges in explicit column mode, not arbitrary multi-selections.
    const maxColumn = allowClippedRows ? getLineMaxColumn(model, selection.startLineNumber) : Number.MAX_SAFE_INTEGER;
    if (
      !Number.isInteger(selection?.startLineNumber) ||
      !Number.isInteger(selection?.endLineNumber) ||
      selection.startLineNumber !== selection.endLineNumber ||
      selection.startLineNumber !== first.startLineNumber + index ||
      selection.startColumn !== Math.min(startColumn, maxColumn) ||
      selection.endColumn !== Math.min(endColumn, maxColumn)
    ) {
      return null;
    }
  }

  return sorted;
}

function buildColumnBlockPasteEdits(selections, text, context) {
  if (!context?.model) {
    return null;
  }

  let expectedLineCount = Number(context.columnBlockLineCount) || 0;
  // Ordinary copying and external apps do not supply our column-block marker.
  // Infer rows only for an actual clipboard paste into matching column targets;
  // snippets, single cursors and ordinary multi-selections retain their behavior.
  if (expectedLineCount <= 1 && context.isClipboardPaste === true &&
    context.isColumnSelectionMode === true &&
    isColumnPasteTargetSelections(selections, selections.length)) {
    expectedLineCount = selections.length;
  }
  const lines = splitColumnBlockText(text, expectedLineCount);
  if (!lines) {
    return null;
  }

  const isColumnPasteContext =
    context.isColumnSelectionMode || isColumnPasteTargetSelections(selections, lines.length);
  if (!isColumnPasteContext) {
    return null;
  }

  const model = context.model;
  const targets = resolveColumnBlockPasteTargets(selections, lines.length);
  if (!targets) {
    return null;
  }

  const lineCount = typeof model.getLineCount === "function" ? model.getLineCount() : 0;
  if (!targets.every((target) => isSingleLineTargetInModel(target, lineCount))) {
    return null;
  }

  return targets.map((target, index) => {
    const lineNumber = target.startLineNumber;
    const lineMaxColumn = getLineMaxColumn(model, lineNumber);
    const startColumn = Math.min(target.startColumn, target.endColumn);
    const endColumn = Math.max(target.startColumn, target.endColumn);
    return {
      range: {
        startLineNumber: lineNumber,
        startColumn: clampColumn(startColumn, lineMaxColumn),
        endLineNumber: lineNumber,
        endColumn: clampColumn(endColumn, lineMaxColumn),
      },
      text: lines[index],
      forceMoveMarkers: true,
    };
  });
}

function resolveColumnBlockPasteTargets(selections, lineCount) {
  if (selections.length === 1) {
    const selection = selections[0];
    if (!isSingleLineSelection(selection)) {
      return null;
    }

    return Array.from({ length: lineCount }, (_, index) => ({
      startLineNumber: selection.startLineNumber + index,
      startColumn: selection.startColumn,
      endLineNumber: selection.startLineNumber + index,
      endColumn: selection.endColumn,
    }));
  }

  if (selections.length !== lineCount) {
    return null;
  }

  // Monaco may return the primary (bottom) cursor first after an upward drag.
  return [...selections].sort((left, right) =>
    left.startLineNumber - right.startLineNumber || left.startColumn - right.startColumn
  );
}

function isColumnPasteTargetSelections(selections, lineCount) {
  if (!Array.isArray(selections) || selections.length <= 1 || selections.length !== lineCount) {
    return false;
  }

  const sorted = [...selections].sort((left, right) =>
    left.startLineNumber - right.startLineNumber ||
    left.startColumn - right.startColumn
  );
  const first = sorted[0];
  const startColumn = first?.startColumn;
  const endColumn = first?.endColumn;
  if (!Number.isInteger(startColumn) || !Number.isInteger(endColumn)) {
    return false;
  }

  for (let index = 0; index < sorted.length; index += 1) {
    const selection = sorted[index];
    if (
      !isSingleLineSelection(selection) ||
      selection.startLineNumber !== first.startLineNumber + index ||
      selection.startColumn !== startColumn ||
      selection.endColumn !== endColumn
    ) {
      return false;
    }
  }

  return true;
}

function isSingleLineTargetInModel(selection, lineCount) {
  return isSingleLineSelection(selection) &&
    selection.startLineNumber >= 1 &&
    selection.startLineNumber <= lineCount;
}

function isSingleLineSelection(selection) {
  return Number.isInteger(selection?.startLineNumber) &&
    Number.isInteger(selection?.endLineNumber) &&
    selection.startLineNumber === selection.endLineNumber;
}

function splitColumnBlockText(text, expectedLineCount) {
  if (expectedLineCount <= 1) {
    return null;
  }

  const lines = text.split(/\r\n|\n|\r/);
  if (lines.length === expectedLineCount) {
    return lines;
  }

  if (lines.length === expectedLineCount + 1 && lines[lines.length - 1] === "") {
    return lines.slice(0, -1);
  }

  return null;
}

function getLineMaxColumn(model, lineNumber) {
  if (typeof model.getLineMaxColumn === "function") {
    const lineMaxColumn = Number(model.getLineMaxColumn(lineNumber));
    if (Number.isFinite(lineMaxColumn) && lineMaxColumn >= 1) {
      return lineMaxColumn;
    }
  }

  return Number.MAX_SAFE_INTEGER;
}

function clampColumn(column, lineMaxColumn) {
  if (!Number.isFinite(column)) {
    return 1;
  }

  return Math.max(1, Math.min(column, lineMaxColumn));
}
