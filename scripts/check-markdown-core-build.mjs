import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import configuration from '../vite.config.js';

// Compile the actual browser entry without writing artifacts or starting a
// server. The app does not import this feature until its UI is migrated.
const entry = fileURLToPath(new URL('../src/features/markdownPreview/core/browser.js', import.meta.url));
const started = performance.now();
const result = await build({
  ...configuration,
  configFile: false,
  logLevel: 'error',
  build: {
    ...configuration.build,
    write: false,
    manifest: false,
    lib: { entry, formats: ['es'], fileName: 'markdown-core' },
  },
});
const output = (Array.isArray(result) ? result : [result]).flatMap(item => item.output);
const chunks = new Map(output.filter(item => item.type === 'chunk').map(item => [item.fileName, item]));
const root = [...chunks.values()].find(chunk => chunk.isEntry && chunk.facadeModuleId === entry);
assert.ok(root, 'The Markdown browser entry must be compiled.');
const initial = new Set();
function visit(file) {
  if (initial.has(file)) return;
  const chunk = chunks.get(file);
  assert.ok(chunk, `Missing bundled dependency: ${file}`);
  initial.add(file);
  for (const dependency of chunk.imports) visit(dependency);
}
visit(root.fileName);
const containsMermaid = chunk => Object.keys(chunk.modules).some(id => /\/node_modules\/(?:mermaid|@mermaid-js)\//u.test(id));
assert.ok([...chunks.values()].some(containsMermaid), 'The diagram library must be bundled.');
assert.ok([...initial].every(file => !containsMermaid(chunks.get(file))),
  'The Markdown entry must not eagerly load the diagram library.');
const stylesheet = output.filter(item => item.type === 'asset' && item.fileName.endsWith('.css'))
  .map(item => typeof item.source === 'string' ? item.source : Buffer.from(item.source).toString('utf8')).join('\n');
assert.ok(stylesheet.includes('@font-face') && stylesheet.includes('KaTeX_Main'),
  'Formula styles and fonts must be included.');
assert.ok(/data:[^;]*;base64,/u.test(stylesheet), 'The library check must bundle the formula fonts.');
assert.ok(!/url\(["']?https?:/u.test(stylesheet), 'Formula fonts must not require a remote server.');
console.log(JSON.stringify({
  seconds: Number(((performance.now() - started) / 1000).toFixed(2)),
  chunks: chunks.size,
  initialBytes: [...initial].reduce((sum, file) => sum + Buffer.byteLength(chunks.get(file).code), 0),
  cssBytes: Buffer.byteLength(stylesheet),
  diagramLoading: 'dynamic',
  output: 'memory only; no server or window',
}));
