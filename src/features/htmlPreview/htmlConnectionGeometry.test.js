import assert from "node:assert/strict";
import test from "node:test";

import { resolveHTMLConnectionGeometry } from "./htmlConnectionGeometry.js";

const editorRect = { left: 0, top: 0, right: 500, width: 500, height: 700 };
const rowRect = { left: 0, top: 0, right: 1000, width: 1000, height: 700 };

test("maps an iframe element through a scaled device preview", () => {
  const geometry = resolveHTMLConnectionGeometry({
    editorRect,
    editorVisiblePosition: { top: 100, height: 20 },
    frameRect: { left: 600, top: 50, right: 800, width: 200, height: 400 },
    previewElementRect: {
      left: 40,
      top: 120,
      right: 240,
      bottom: 200,
      viewportWidth: 400,
      viewportHeight: 800,
      width: 200,
      height: 80,
    },
    rowRect,
  });

  assert.deepEqual(geometry.editorDot, { x: 490, y: 110 });
  assert.deepEqual(geometry.previewDot, { x: 630, y: 130 });
  assert.equal(geometry.width, 1000);
  assert.equal(geometry.height, 700);
});

test("uses the visible portion when an element is partly outside the iframe", () => {
  const geometry = resolveHTMLConnectionGeometry({
    editorRect,
    editorVisiblePosition: { top: 60, height: 20 },
    frameRect: { left: 600, top: 100, right: 900, width: 300, height: 300 },
    previewElementRect: {
      left: 20,
      top: -60,
      right: 180,
      bottom: 40,
      viewportWidth: 300,
      viewportHeight: 300,
      width: 160,
      height: 100,
    },
    rowRect,
  });

  assert.deepEqual(geometry.previewDot, { x: 630, y: 120 });
});

test("hides the line when the preview element is outside the iframe", () => {
  const geometry = resolveHTMLConnectionGeometry({
    editorRect,
    editorVisiblePosition: { top: 60, height: 20 },
    frameRect: { left: 600, top: 100, right: 900, width: 300, height: 300 },
    previewElementRect: {
      left: 20,
      top: 340,
      right: 180,
      bottom: 400,
      viewportWidth: 300,
      viewportHeight: 300,
      width: 160,
      height: 60,
    },
    rowRect,
  });

  assert.equal(geometry, null);
});
