import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const directory = path.resolve(process.argv[2] ?? 'dist');
const manifest = JSON.parse(fs.readFileSync(path.join(directory, '.vite/manifest.json'), 'utf8'));
const entryKeys = Object.keys(manifest).filter((key) => manifest[key].isEntry);
assert.equal(entryKeys.length, 1, 'The production application must have one entry.');
function visit(key, keys) {
  assert.ok(manifest[key], `Missing imported chunk: ${key}`);
  if (keys.has(key)) return;
  keys.add(key);
  for (const dependency of manifest[key].imports ?? []) visit(dependency, keys);
}
const bootstrapKeys = new Set();
visit(entryKeys[0], bootstrapKeys);
assert.ok([...bootstrapKeys].every(key => manifest[key].name !== 'editor-core'),
  'Monaco must wait until its selected message table has loaded.');
// Shared code with lazy JSON modules can make Rollup assign App a chunk key.
// Follow the real entry's dynamic import instead of assuming a source-file key.
const appKeys = (manifest[entryKeys[0]].dynamicImports ?? []).filter(key => manifest[key]?.name === 'App');
assert.equal(appKeys.length, 1, 'The entry must dynamically import exactly one application.');
const appKey = appKeys[0];
assert.ok(manifest[appKey]?.isDynamicEntry && !bootstrapKeys.has(appKey),
  'The application must start after language initialization.');
const messageKeys = Object.keys(manifest).filter(key => /^nls\.messages(?:\.|$)/.test(manifest[key].name ?? '')
  || /^src\/i18n\/monaco\/(?:pt-BR|sv)\.json$/.test(key));
assert.equal(messageKeys.length, 11, 'Expected English, eight bundled translations, Portuguese, and Swedish.');
assert.ok(messageKeys.every(key => manifest[key].isDynamicEntry && !bootstrapKeys.has(key)),
  'Editor message tables must load on demand.');
const englishKey = messageKeys.find(key => manifest[key].name === 'nls.messages');
assert.ok(englishKey, 'Missing English fallback table.');
const initialKeys = new Set(bootstrapKeys);
visit(appKey, initialKeys);
visit(englishKey, initialKeys);
const measure = (file) => {
  const content = fs.readFileSync(path.join(directory, file));
  return { file, bytes: content.length, gzip: zlib.gzipSync(content).length };
};
const initial = [...initialKeys].map((key) => measure(manifest[key].file));
assert.ok(initial.every(({ file }) => !/\/(?:language|syntax)-/.test(file)),
  'A language resource is statically reachable from the entry. Check shared preload helpers.');
const css = [...new Set([...initialKeys].flatMap((key) => manifest[key].css ?? []))].map(measure);
for (const key of ['src/features/editor/jsonLanguageGrammar.js', 'src/features/editor/jsonLanguageDiagnostics.js',
  'src/features/jsonExplorer/core/formatDocument.js', 'node_modules/prettier/standalone.mjs',
  'node_modules/prettier/plugins/babel.mjs', 'node_modules/prettier/plugins/estree.mjs',
  'src/features/yamlSchema/support.js']) {
  assert.ok(manifest[key]?.isDynamicEntry && !initialKeys.has(key), `Language resource must load on demand: ${key}`);
}
// Shared helpers can move Mermaid's dynamic import into another chunk. Locate
// the renderer itself here; verify diagram loading independently below.
const markdownEntries = Object.keys(manifest).filter(key => manifest[key].name === 'browser'
  && manifest[key].isDynamicEntry);
assert.equal(markdownEntries.length, 1, 'The application must contain one lazy Markdown renderer.');
const markdownKey = markdownEntries[0];
assert.ok(!initialKeys.has(markdownKey), 'Markdown must wait until its preview is needed.');
const astKeys = Object.keys(manifest).filter(key => manifest[key].name === 'astIndex');
assert.equal(astKeys.length, 1, 'Markdown editing and inspection must share one lazy parser.');
for (const key of [...astKeys, 'src/features/markdownEditing/core/index.js', 'src/features/markdownInspection/diagnostics.js']) {
  assert.ok(manifest[key]?.isDynamicEntry && !initialKeys.has(key), `Markdown operation must load on demand: ${key}`);
}
const markdownKeys = new Set();
visit(markdownKey, markdownKeys);
const mermaidKeys = Object.keys(manifest).filter(key => /mermaid/i.test(manifest[key].name ?? ''));
assert.ok(mermaidKeys.length > 0 && mermaidKeys.some(key => manifest[key].isDynamicEntry),
  'Markdown diagrams must be included as a lazy resource.');
assert.ok(mermaidKeys.every(key => !initialKeys.has(key) && !markdownKeys.has(key)),
  'Mermaid must wait for an actual diagram, including ordinary Markdown documents.');
for (const file of ['KaTeX-LICENSE.txt', 'KaTeX-Fonts-OFL.txt', 'Mermaid-LICENSE.txt', 'Codicons-NOTICE.txt',
  'libxml2-Copyright.txt', 'libxml2-Source-NOTICES.txt']) {
  assert.ok(fs.readFileSync(path.join(directory, 'third-party-licenses', file), 'utf8').trim(),
    `Missing bundled attribution: ${file}`);
}
const languages = Object.values(manifest).filter(({ name }) => /^language-/.test(name ?? ''));
for (const family of ['json', 'typescript', 'html', 'css']) {
  assert.ok(languages.some((chunk) => chunk.name === `language-${family}` && chunk.isDynamicEntry),
    `Missing lazy service chunk: ${family}`);
}
for (const grammar of ['javascript', 'typescript', 'html', 'css', 'protobuf']) {
  assert.ok(Object.values(manifest).some((chunk) => chunk.name === `syntax-${grammar}` && chunk.isDynamicEntry),
    `Missing lazy grammar chunk: ${grammar}`);
}
const workers = fs.readdirSync(path.join(directory, 'assets')).filter((file) => /\.worker-[^.]+\.js$/.test(file));
for (const family of ['editor', 'json', 'ts', 'html', 'css', 'textDiff', 'yaml']) {
  assert.ok(workers.some((file) => file.startsWith(`${family}.worker-`)), `Missing worker: ${family}`);
}
for (const file of ['Swift-LICENSE.txt', 'Swift-NOTICE.txt']) {
  assert.ok(fs.readFileSync(path.join(directory, 'third-party-licenses', file), 'utf8').trim(),
    `Missing Swift comparison attribution: ${file}`);
}
const readSource = relative => fs.readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8');
assert.equal(fs.readFileSync(path.join(directory, 'LICENSE'), 'utf8'), readSource('LICENSE'));
const dependencyNotices = fs.readFileSync(path.join(directory, 'third-party-licenses/JavaScript-NOTICES.txt'), 'utf8');
for (const source of ['node_modules/react/LICENSE', 'node_modules/monaco-editor/ThirdPartyNotices.txt',
  'node_modules/dompurify/LICENSE', 'scripts/dependency-licenses/remark-math.txt']) {
  assert.ok(dependencyNotices.includes(readSource(source).trimEnd()), `Missing full notice: ${source}`);
}
console.log(JSON.stringify({
  measurement: 'English startup includes bootstrap, application, editor core, and English messages; translated startups add only their selected message table.',
  bootstrap: [...bootstrapKeys].map(key => measure(manifest[key].file)),
  initial,
  initialJS: initial.reduce((sum, { bytes }) => sum + bytes, 0),
  css,
  initialCSS: css.reduce((sum, { bytes }) => sum + bytes, 0),
  editorLocales: messageKeys.map(key => {
    const keys = new Set(initialKeys);
    visit(key, keys);
    const extra = [...keys].filter(key => !initialKeys.has(key)).map(key => measure(manifest[key].file));
    return { locale: manifest[key].name, extra, startupJS: initial.reduce((sum, item) => sum + item.bytes, 0)
      + extra.reduce((sum, item) => sum + item.bytes, 0) };
  }),
  languages: languages.map(({ file }) => measure(file)),
  workers: workers.map((file) => measure(`assets/${file}`)),
}, null, 2));
