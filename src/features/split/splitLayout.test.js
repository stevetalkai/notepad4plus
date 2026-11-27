import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PRIMARY_EDITOR_WIDTH_RATIO,
  MAX_PRIMARY_EDITOR_WIDTH_RATIO,
  MIN_PRIMARY_EDITOR_WIDTH_RATIO,
  clampPrimaryEditorWidthRatio,
  primaryEditorRatioFromHandleClientX,
  readStoredPrimaryEditorWidthRatio,
  splitEditorFlexStyles,
} from "./splitLayout.js";

test("clamps the primary editor width so both editors remain usable", () => {
  assert.equal(
    clampPrimaryEditorWidthRatio(Number.NaN),
    DEFAULT_PRIMARY_EDITOR_WIDTH_RATIO
  );
  assert.equal(clampPrimaryEditorWidthRatio(0), MIN_PRIMARY_EDITOR_WIDTH_RATIO);
  assert.equal(clampPrimaryEditorWidthRatio(1), MAX_PRIMARY_EDITOR_WIDTH_RATIO);
  assert.equal(clampPrimaryEditorWidthRatio(0.6), 0.6);
});

test("computes the primary editor ratio from the internal splitter", () => {
  const groupRect = { left: 100, right: 900, width: 800 };

  assert.equal(primaryEditorRatioFromHandleClientX(500, groupRect), 0.5);
  assert.equal(
    primaryEditorRatioFromHandleClientX(120, groupRect),
    MIN_PRIMARY_EDITOR_WIDTH_RATIO
  );
  assert.equal(
    primaryEditorRatioFromHandleClientX(880, groupRect),
    MAX_PRIMARY_EDITOR_WIDTH_RATIO
  );
});

test("creates complementary flex styles for the two editor panes", () => {
  const styles = splitEditorFlexStyles(0.6);

  assert.deepEqual(styles.primary, { flex: "0.6 1 0%" });
  assert.deepEqual(styles.secondary, { flex: "0.4 1 0%" });
});

test("reads only valid stored primary editor ratios", () => {
  const values = new Map([
    ["missing", null],
    ["bad", "wide"],
    ["valid", "0.62"],
  ]);
  const storage = {
    getItem(key) {
      return values.get(key) ?? null;
    },
  };

  assert.equal(
    readStoredPrimaryEditorWidthRatio(storage, "missing"),
    DEFAULT_PRIMARY_EDITOR_WIDTH_RATIO
  );
  assert.equal(
    readStoredPrimaryEditorWidthRatio(storage, "bad"),
    DEFAULT_PRIMARY_EDITOR_WIDTH_RATIO
  );
  assert.equal(readStoredPrimaryEditorWidthRatio(storage, "valid"), 0.62);
});
