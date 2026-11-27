import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const fallbackDirectory = fileURLToPath(new URL('./native-dependency-licenses/', import.meta.url));
const fallbackFiles = JSON.parse(readFileSync(join(fallbackDirectory, 'packages.json'), 'utf8'));
const extraFiles = {
  'aws-lc-sys@0.45.0': ['aws-lc/LICENSE', 'aws-lc/third_party/fiat/LICENSE'],
  'regex-syntax@0.8.11': ['src/unicode_tables/LICENSE-UNICODE'],
  'ring@0.17.14': ['src/polyfill/once_cell/LICENSE-APACHE', 'src/polyfill/once_cell/LICENSE-MIT', 'third_party/fiat/LICENSE'],
  'rquickjs-sys@0.14.0': ['quickjs/LICENSE', 'vendor/wasi-libc/NOTICE.md'],
  'tracing-core@0.1.36': ['src/spin/LICENSE'],
};
const nativeDirectory = resolve('src-tauri');
const staticNotices = /^(?:licen[cs]es?|(?:third[ -_]?party[ -_]?)?notices?|copying|unlicense|copyright)(?:[. _-].*)?$/i;
const separator = '\n\n' + '='.repeat(72) + '\n\n';

function cargoPackages(target) {
  const metadata = JSON.parse(execFileSync('cargo', [
    'metadata', '--locked', '--format-version', '1', '--filter-platform', target,
  ], { cwd: nativeDirectory, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }));
  const nodes = new Map(metadata.resolve.nodes.map(node => [node.id, node]));
  const visited = new Set();
  const pending = [metadata.resolve.root];
  while (pending.length) {
    const id = pending.pop();
    if (visited.has(id)) continue;
    visited.add(id);
    for (const dependency of nodes.get(id).deps) {
      if (dependency.dep_kinds.some(kind => kind.kind !== 'dev')) pending.push(dependency.pkg);
    }
  }
  return metadata.packages.filter(pkg => visited.has(pkg.id) && pkg.source);
}

function crateNotices(pkg) {
  const root = dirname(pkg.manifest_path);
  const key = `${pkg.name}@${pkg.version}`;
  const files = readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isFile() && staticNotices.test(entry.name))
    .map(entry => entry.name);
  if (pkg.license_file) files.push(pkg.license_file);
  const packaged = [...new Set([...files, ...(extraFiles[key] ?? [])])].sort();
  const fallback = fallbackFiles[key] ?? [];
  if (!files.length && !fallback.length) {
    throw new Error(`${key} has no license text. Record its release license in native-dependency-licenses before packaging.`);
  }
  return [...packaged.map(file => [file, resolve(root, file)]),
    ...fallback.map(file => [file, join(fallbackDirectory, file)])];
}

function cargoTarget() {
  if (process.env.TAURI_ENV_TARGET_TRIPLE) return process.env.TAURI_ENV_TARGET_TRIPLE;
  const info = execFileSync('rustc', ['-vV'], { cwd: nativeDirectory, encoding: 'utf8' });
  const host = info.match(/^host: (\S+)$/m)?.[1];
  if (!host) throw new Error('Could not read the Rust host target.');
  return host;
}

const target = cargoTarget();
const targets = target === 'universal-apple-darwin' ? ['aarch64-apple-darwin', 'x86_64-apple-darwin'] : [target];
const packages = [...new Map(targets.flatMap(cargoPackages).map(pkg => [pkg.id, pkg])).values()]
  .sort((left, right) => left.id.localeCompare(right.id, 'en'));
const bodies = new Map();
const sections = packages.map(pkg => {
  if (pkg.source !== 'registry+https://github.com/rust-lang/crates.io-index') {
    throw new Error(`Add a corresponding source URL for ${pkg.id}.`);
  }
  const files = crateNotices(pkg).map(([name, path]) => {
    const body = readFileSync(path, 'utf8').replace(/^\uFEFF/, '').replaceAll('\r\n', '\n').trimEnd();
    if (!body.trim()) throw new Error(`Empty license text for ${pkg.id}: ${name}`);
    if (!bodies.has(body)) bodies.set(body, bodies.size + 1);
    return `  [${bodies.get(body)}] ${name}`;
  });
  const source = `https://crates.io/api/v1/crates/${pkg.name}/${encodeURIComponent(pkg.version)}/download`;
  return [`${pkg.name} ${pkg.version}`, `Declared license: ${pkg.license ?? pkg.license_file}`,
    `Corresponding source archive: ${source}`, ...files].join('\n');
});
const rustNotices = [
  `Rust third-party dependencies for ${target}`,
  'This list includes the build dependencies of the locked application. Each URL provides the source for the listed version, including dependencies covered by the Mozilla Public License 2.0.',
  sections.join('\n\n'),
  ...[...bodies].map(([body, id]) => `[${id}]\n\n${body}`),
].join(separator) + '\n';

const webNotices = resolve('dist/third-party-licenses');
const noticeNames = readdirSync(webNotices).filter(name => name.endsWith('.txt')).sort();
const notices = noticeNames.map(name => `${name}\n\n${readFileSync(join(webNotices, name), 'utf8').trimEnd()}`);
const projectLicense = resolve('dist/LICENSE');
if (existsSync(projectLicense)) notices.unshift(`Application license\n\n${readFileSync(projectLicense, 'utf8').trimEnd()}`);
const bundledFile = join(nativeDirectory, 'bundle/third-party-licenses/Notices.txt');
writeFileSync(bundledFile, ['Software licenses and third-party notices', ...notices, rustNotices.trimEnd()].join(separator) + '\n');
console.log(`Included license texts and source links for ${packages.length} Rust dependencies (${target}).`);
