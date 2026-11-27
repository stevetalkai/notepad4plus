// Source: fixed main de52d696; preserve its Markdown behavior.
const ALIGNMENT_THRESHOLD_PX = 1;
const NON_POSITIONAL_BLOCK_TYPES = new Set(["definition", "footnote", "frontmatter"]);

// 逐块对齐两侧绝对 top：哪一侧更浅，就在当前块之前补高哪一侧。
export function computeMarkdownAlignmentZones({ anchors, threshold = ALIGNMENT_THRESHOLD_PX }) {
  const editorZones = [];
  const previewZones = [];
  let insertedEditorHeight = 0;
  let insertedPreviewHeight = 0;

  for (const anchor of Array.isArray(anchors) ? anchors : []) {
    const blockID = anchor?.blockID;
    const startLine = Number(anchor?.startLine);
    const editorTop = Number(anchor?.editorTop);
    const previewTop = Number(anchor?.previewTop);

    if (
      !blockID ||
      !Number.isInteger(startLine) ||
      startLine < 1 ||
      !Number.isFinite(editorTop) ||
      !Number.isFinite(previewTop)
    ) {
      continue;
    }

    const delta = (previewTop + insertedPreviewHeight) - (editorTop + insertedEditorHeight);
    if (delta > threshold) {
      const heightInPx = Math.round(delta);
      editorZones.push({
        afterLineNumber: startLine - 1,
        heightInPx,
        blockID,
      });
      insertedEditorHeight += heightInPx;
    } else if (delta < -threshold) {
      const heightInPx = Math.round(-delta);
      previewZones.push({
        beforeBlockID: blockID,
        heightInPx,
        blockID,
      });
      insertedPreviewHeight += heightInPx;
    }
  }

  return { editorZones, previewZones };
}

export function computeEditorAlignmentZones(options) {
  return computeMarkdownAlignmentZones(options).editorZones;
}

export function correctedPreviewZoneBox({ desiredHeight, measuredShift }) {
  const desired = Number(desiredHeight);
  const shifted = Number(measuredShift);
  if (!Number.isFinite(desired) || desired < 0 || !Number.isFinite(shifted)) {
    return { heightInPx: 0, marginBottomInPx: 0 };
  }

  const extent = desired - (shifted - desired);
  return {
    heightInPx: Math.max(0, extent),
    marginBottomInPx: Math.min(0, extent),
  };
}

// 只保留顶层块：嵌套块（列表项、引用内段落）与父块高度重叠，参与对齐会互相干扰。
export function topLevelMarkdownBlocks(blocks) {
  const usable = (Array.isArray(blocks) ? blocks : []).filter((block) => {
    const startLine = Number(block?.startLine);
    const endLine = Number(block?.endLine || block?.startLine);
    return (
      Boolean(block?.id) &&
      !NON_POSITIONAL_BLOCK_TYPES.has(block?.type) &&
      Number.isInteger(startLine) &&
      startLine >= 1 &&
      Number.isInteger(endLine) &&
      endLine >= startLine
    );
  });

  usable.sort((left, right) => {
    const startDiff = Number(left.startLine) - Number(right.startLine);
    if (startDiff !== 0) {
      return startDiff;
    }
    return Number(right.endLine || right.startLine) - Number(left.endLine || left.startLine);
  });

  const topLevel = [];
  let lastEndLine = 0;
  for (const block of usable) {
    if (Number(block.startLine) > lastEndLine) {
      topLevel.push(block);
      lastEndLine = Number(block.endLine || block.startLine);
    }
  }

  return topLevel;
}

export function measureEditorBlockTops(editor, blocks) {
  const measurements = new Map();
  const model = editor?.getModel?.();
  const lineCount = model?.getLineCount?.() || 0;

  for (const block of Array.isArray(blocks) ? blocks : []) {
    const blockID = block?.id;
    const startLine = Number(block?.startLine);
    if (!blockID || !Number.isInteger(startLine) || startLine < 1 || startLine > lineCount) {
      continue;
    }

    const top = Number(editor?.getTopForLineNumber?.(startLine));
    if (Number.isFinite(top) && top >= 0) {
      measurements.set(blockID, top);
    }
  }

  return measurements;
}

export function measurePreviewBlockTops(preview, blocks) {
  const measurements = new Map();
  const previewRect = preview?.getBoundingClientRect?.();
  if (!previewRect) {
    return measurements;
  }

  const scrollTop = Number(preview.scrollTop) || 0;
  for (const block of Array.isArray(blocks) ? blocks : []) {
    const blockID = block?.id;
    if (!blockID) {
      continue;
    }

    const element = preview.querySelector?.(`[data-md-block-id="${blockID}"]`);
    const rect = element?.getBoundingClientRect?.();
    if (!rect) {
      continue;
    }

    const top = rect.top - previewRect.top + scrollTop;
    if (Number.isFinite(top)) {
      measurements.set(blockID, top);
    }
  }

  return measurements;
}
