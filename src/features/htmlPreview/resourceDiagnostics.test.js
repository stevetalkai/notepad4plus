import assert from "node:assert/strict";
import test from "node:test";
import {
  HTML_RESOURCE_INSPECTION_CHECKS,
  runHTMLResourceInspection,
} from "./resourceDiagnostics.js";

const BASE_URL = "http://127.0.0.1:9000/__preview-root__/token/";

test("checks HTML attributes, srcset and CSS resources", async () => {
  const requestedPaths = [];
  const source = [
    '<link rel="stylesheet" href="styles/site.css">',
    '<script src="scripts/app.js"></script>',
    '<img src="images/cover.png" srcset="data:image/png;base64,AAAA 1x, images/cover@2x.png 2x">',
    '<video poster="images/poster.jpg"></video>',
    '<div style="background: url(\'images/card.png\')"></div>',
    '<style>@import "styles/print.css"; .hero { background: url(images/hero.svg); }</style>',
  ].join("\n");

  const report = await runHTMLResourceInspection(source, {
    baseURL: BASE_URL,
    fetchImpl: async url => {
      requestedPaths.push(url.pathname);
      return { ok: true, status: 200 };
    },
  });

  assert.equal(report.issues.length, 0);
  assert.equal(report.completedCount, HTML_RESOURCE_INSPECTION_CHECKS.length);
  [
    "styles/site.css",
    "scripts/app.js",
    "images/cover.png",
    "images/cover@2x.png",
    "images/poster.jpg",
    "images/card.png",
    "styles/print.css",
    "images/hero.svg",
  ].forEach(path => assert.equal(requestedPaths.some(value => value.endsWith(path)), true, path));
});

test("reports missing files and paths that a local preview cannot use", async () => {
  const source = [
    '<img src="missing.png">',
    '<img src="../outside.png">',
    '<img src="file:///Users/example/private.png">',
    '<img src="~/Pictures/cover.png">',
    '<script src="scripts\\app.js"></script>',
  ].join("\n");

  const report = await runHTMLResourceInspection(source, {
    baseURL: BASE_URL,
    fetchImpl: async () => ({ ok: false, status: 404 }),
  });
  const codes = new Set(report.issues.map(issue => issue.code));

  assert.equal(codes.has("resource-missing"), true);
  assert.equal(codes.has("resource-outside-folder"), true);
  assert.equal(codes.has("resource-file-url"), true);
  assert.equal(codes.has("resource-home-shortcut"), true);
  assert.equal(codes.has("resource-backslash"), true);
  assert.equal(report.issues.find(issue => issue.code === "resource-missing")?.line, 1);
});

test("skips remote, embedded and page-only references", async () => {
  let requestCount = 0;
  const source = [
    '<img src="https://example.com/cover.png">',
    '<img src="//cdn.example.com/cover.png">',
    '<img src="data:image/png;base64,AAAA">',
    '<a href="#details">Details</a>',
  ].join("\n");

  const report = await runHTMLResourceInspection(source, {
    baseURL: BASE_URL,
    fetchImpl: async () => {
      requestCount += 1;
      return { ok: true, status: 200 };
    },
  });

  assert.equal(report.issues.length, 0);
  assert.equal(requestCount, 0);
});

test("uses a local base element when resolving resources", async () => {
  let requestedPath = "";
  const source = '<base href="assets/"><img src="cover.png">';

  const report = await runHTMLResourceInspection(source, {
    baseURL: BASE_URL,
    fetchImpl: async url => {
      requestedPath = url.pathname;
      return { ok: true, status: 200 };
    },
  });

  assert.equal(report.issues.length, 0);
  assert.equal(requestedPath.endsWith("/__preview-root__/token/assets/cover.png"), true);
});

test("does not treat style-like text inside scripts as CSS", async () => {
  const requestedPaths = [];
  const source = [
    '<script>const sample = `<style>.fake { background: url(fake.png); }</style>`;</script>',
    '<style>.real { background: url(real.png); }</style>',
  ].join("\n");

  await runHTMLResourceInspection(source, {
    baseURL: BASE_URL,
    fetchImpl: async url => {
      requestedPaths.push(url.pathname);
      return { ok: true, status: 200 };
    },
  });

  assert.equal(requestedPaths.some(path => path.endsWith("real.png")), true);
  assert.equal(requestedPaths.some(path => path.endsWith("fake.png")), false);
});

test("asks the user to save an untitled document before checking local files", async () => {
  const report = await runHTMLResourceInspection('<img src="images/cover.png">');

  assert.equal(report.issues.some(issue => issue.code === "resource-base-unavailable"), true);
});
