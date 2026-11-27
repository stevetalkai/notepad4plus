import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

// Real Monaco text models/undo service, without starting an App or browser.
// The editor UI imports only need these inert DOM placeholders at startup.
export async function loadMonacoModelRuntime() {
  const result = await build({
    stdin: {
      contents: 'export * from "monaco-editor/esm/vs/editor/editor.api.js";',
      resolveDir: fileURLToPath(new URL("../../", import.meta.url)),
    },
    bundle: true,
    format: "cjs",
    write: false,
    loader: { ".css": "empty", ".ttf": "empty" },
  });
  const element = () => ({
    style: {}, append() {}, appendChild() {}, remove() {}, setAttribute() {},
    classList: { add() {} }, addEventListener() {}, removeEventListener() {},
  });
  const module = { exports: {} };
  const context = vm.createContext({
    module, exports: module.exports, console, URL, URLSearchParams,
    performance, crypto, TextEncoder, TextDecoder,
    setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
    navigator: { userAgent: "Node.js", language: "en-US" },
    location: new URL("http://localhost/"),
    addEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  context.window = context;
  context.self = context;
  context.document = {
    defaultView: context, createElement: element, head: element(), body: element(),
    queryCommandSupported: () => false,
  };
  vm.runInContext(result.outputFiles[0].text, context);
  for (const id of ["html", "xml"]) module.exports.languages.register({ id });
  return module.exports;
}
