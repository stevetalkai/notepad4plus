import assert from "node:assert/strict";
import test from "node:test";
import {
  annotateHTMLElements,
  buildHTMLEnhancedPreview,
  buildHTMLLocatorPreview,
} from "./htmlPreviewLocator.js";

test("adds source positions and complete ranges to nested HTML elements", () => {
  const source = '<main><section id="intro"><h1>Hello</h1></section><img src="a.png"></main>';
  const annotated = annotateHTMLElements(source);

  assert.match(annotated, /<main data-notepad-source-start="0" data-notepad-source-tag-end="6" data-notepad-source-end="74">/u);
  assert.match(annotated, /<section data-notepad-source-start="6" data-notepad-source-tag-end="26" data-notepad-source-end="50" id="intro">/u);
  assert.match(annotated, /<img data-notepad-source-start="50" data-notepad-source-tag-end="67" data-notepad-source-end="67" src="a\.png">/u);
});

test("does not annotate tag-looking text in comments or scripts", () => {
  const source = '<!-- <main> --><script>const value = "<section>";</script><main></main>';
  const annotated = annotateHTMLElements(source);

  assert.equal((annotated.match(/data-notepad-source-start/gu) || []).length, 2);
  assert.match(annotated, /<!-- <main> -->/u);
  assert.match(annotated, /const value = "<section>"/u);
});

test("builds a runnable locator preview before a page content policy", () => {
  const preview = buildHTMLLocatorPreview(
    '<html><head><meta http-equiv="Content-Security-Policy" content="script-src none"></head><body><button>Buy</button></body></html>',
    "http://127.0.0.1:9000/root/"
  );

  const bridgeOffset = preview.indexOf("data-notepad-locator-bridge");
  const policyOffset = preview.indexOf("Content-Security-Policy");
  assert.ok(bridgeOffset > 0 && bridgeOffset < policyOffset);
  assert.match(preview, /<base href="http:\/\/127\.0\.0\.1:9000\/root\/">/u);
  assert.match(preview, /channel = "notepad-html-locator"/u);
  assert.match(preview, /type: "position"/u);
  assert.match(preview, /addEventListener\("scroll", schedulePosition, true\)/u);
  assert.match(preview, /viewportWidth: innerWidth/u);
});

test("tolerates incomplete elements by extending their range to the end", () => {
  const source = "<main><section>Draft";
  const annotated = annotateHTMLElements(source);

  assert.match(annotated, /<main data-notepad-source-start="0" data-notepad-source-tag-end="6" data-notepad-source-end="20">/u);
  assert.match(annotated, /<section data-notepad-source-start="6" data-notepad-source-tag-end="15" data-notepad-source-end="20">/u);
});

test("adds the error monitor independently or together with the locator", () => {
  const errorsOnly = buildHTMLEnhancedPreview('<img src="missing.png">', "", {
    errorMonitor: true,
  });
  const combined = buildHTMLEnhancedPreview("<button>Buy</button>", "", {
    errorMonitor: true,
    locator: true,
  });

  assert.match(errorsOnly, /data-notepad-error-monitor-bridge/u);
  assert.doesNotMatch(errorsOnly, /data-notepad-locator-bridge/u);
  assert.match(errorsOnly, /data-notepad-source-start="0"/u);
  assert.match(combined, /data-notepad-error-monitor-bridge/u);
  assert.match(combined, /data-notepad-locator-bridge/u);
});
