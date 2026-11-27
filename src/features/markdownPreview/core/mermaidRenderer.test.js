import test from "node:test";
import assert from "node:assert/strict";
import { createMermaidRenderer, mermaidThemeConfig } from "./mermaidRenderer.js";
import { buildPreviewPalette } from "../../preview/previewPalette.js";

const palette = buildPreviewPalette({ colors: { "editor.background": "#183b29" }, rules: [] }, "dark");

function fixture(source = "graph TD; A-->B") {
  const classes = new Set();
  const wrapper = {
    dataset: { mermaidSource: source, sourceLine: "8", mdBlockId: "diagram" },
    classList: { add: value => classes.add(value), remove: value => classes.delete(value) },
    innerHTML: "previous SVG",
  };
  return {
    wrapper, classes, scrollTop: 340,
    querySelectorAll: selector => selector.startsWith(".markdown-mermaid") ? [wrapper] : [],
  };
}

test("preview diagram colors are explicit and default/export config never inherits them", () => {
  assert.equal(mermaidThemeConfig(palette, false).themeVariables.background, "#183b29");
  assert.deepEqual(mermaidThemeConfig(undefined, false), {
    startOnLoad: false, securityLevel: "strict", theme: "default",
  });
  assert.equal(mermaidThemeConfig(undefined, true).theme, "dark");
});

test("simultaneous preview and export render in order with separate configuration", async () => {
  let active;
  const events = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const renderer = createMermaidRenderer({
    initialize: config => { active = config; events.push(config.theme); },
    render: async () => {
      const config = active;
      if (config.theme === "base") await gate;
      assert.equal(active, config);
      return { svg: config.theme };
    },
  });
  const preview = fixture(), exported = fixture();
  const first = renderer(preview, { palette, repaint: true });
  const second = renderer(exported, { repaint: true });
  await Promise.resolve();
  assert.deepEqual(events, ["base"]);
  release();
  await Promise.all([first, second]);
  assert.deepEqual(events, ["base", "default"]);
  assert.equal(preview.wrapper.innerHTML, "base");
  assert.equal(exported.wrapper.innerHTML, "default");
});

test("repainting preserves diagram wrapper, source metadata and preview scroll position", async () => {
  const preview = fixture();
  const original = preview.wrapper;
  const renderer = createMermaidRenderer({
    initialize() {}, render: async () => ({ svg: "<svg>new</svg>" }),
  });
  await renderer(preview, { palette, repaint: true });
  assert.equal(preview.wrapper, original);
  assert.equal(preview.wrapper.dataset.sourceLine, "8");
  assert.equal(preview.wrapper.dataset.mdBlockId, "diagram");
  assert.equal(preview.scrollTop, 340);
  assert.equal(preview.wrapper.innerHTML, "<svg>new</svg>");
});

test("rapid theme changes do not install a stale diagram render", async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let count = 0;
  const renderer = createMermaidRenderer({
    initialize() {},
    render: async () => {
      count += 1;
      if (count === 1) await gate;
      return { svg: count === 1 ? "stale" : "latest" };
    },
  });
  const preview = fixture();
  const first = renderer(preview, { palette, repaint: true });
  await Promise.resolve();
  const second = renderer(preview, { repaint: true });
  release();
  await Promise.all([first, second]);
  assert.equal(preview.wrapper.innerHTML, "latest");
});

test("a failed diagram does not prevent later export or repaint", async () => {
  let fails = true;
  const renderer = createMermaidRenderer({
    initialize() {},
    render: async () => { if (fails) throw new Error("invalid graph"); return { svg: "fixed" }; },
  });
  const preview = fixture();
  await renderer(preview, { palette, repaint: true });
  assert.equal(preview.classes.has("markdown-render-error"), true);
  fails = false;
  await renderer(preview, { repaint: true });
  assert.equal(preview.classes.has("markdown-render-error"), false);
  assert.equal(preview.wrapper.innerHTML, "fixed");
});
