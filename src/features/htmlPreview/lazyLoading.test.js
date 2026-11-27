import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("loads HTML preview features through a dynamic component", async () => {
  const area = await readFile(new URL("./HTMLPreviewArea.jsx", import.meta.url), "utf8");
  const workspace = await readFile(new URL("../layout/DocumentWorkspace.jsx", import.meta.url), "utf8");
  assert.match(area, /lazy\(\(\) => import\('\.\/HTMLPreviewFeature\.jsx'\)\)/u);
  assert.doesNotMatch(area, /from '\.\/HTMLPreviewFeature\.jsx'/u);
  const imports = [...workspace.matchAll(/from '\.\.\/htmlPreview\/([^']+)'/gu)].map(match => match[1]).sort();
  assert.deepEqual(imports, ["HTMLPreviewArea.jsx", "useHTMLPreview.js"]);
});

test("the preview frame never shares the application origin", async () => {
  const device = await readFile(new URL("./HTMLDevicePreview.jsx", import.meta.url), "utf8");
  assert.match(device, /sandbox="allow-downloads allow-forms allow-modals allow-popups allow-scripts"/u);
  assert.doesNotMatch(device, /allow-same-origin|contentDocument/u);
});
