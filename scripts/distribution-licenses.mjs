import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('..', import.meta.url));
const supplementalLicenses = {
  '@vscode/l10n@0.0.18': 'vscode-l10n.txt',
  'fastdom@1.0.12': 'fastdom.txt',
  'format@0.2.2': 'format.txt',
  'rehype-katex@7.0.1': 'remark-math.txt',
  'remark-math@6.0.0': 'remark-math.txt',
  'strictdom@1.0.1': 'strictdom.txt',
};
const noticeName = /^(?:licen[cs]e|copying|notices?|third[-_ ]?party[-_ ]?notices?)(?:[-_. ].+)?$/i;
const read = file => readFileSync(file, 'utf8');

function dependencyNotices() {
  const { packages } = JSON.parse(read(join(project, 'package-lock.json')));
  const notices = ['License notices for the installed JavaScript runtime dependencies.'];
  const included = new Set();

  for (const [installedPath, dependency] of Object.entries(packages).sort()) {
    if (!installedPath || dependency.dev) continue;
    const directory = join(project, installedPath);
    const manifest = join(directory, 'package.json');
    if (dependency.optional && !existsSync(manifest)) continue;
    const { name, version } = JSON.parse(read(manifest));
    const label = `${name}@${version}`;
    if (included.has(label)) continue;
    included.add(label);

    const files = readdirSync(directory, { withFileTypes: true })
      .filter(file => file.isFile() && noticeName.test(file.name))
      .map(file => file.name).sort();
    const supplemental = supplementalLicenses[label];
    if (files.length) {
      for (const file of files) {
        notices.push(`${label} / ${file}\n\n${read(join(directory, file)).trimEnd()}`);
      }
    } else if (supplemental) {
      const file = join(project, 'scripts', 'dependency-licenses', supplemental);
      notices.push(`${label}\n\n${read(file).trimEnd()}`);
    } else {
      throw new Error(`Missing distribution license for ${label}. Add its upstream notice.`);
    }
  }
  return notices.join('\n\n') + '\n';
}

export function distributionLicenses() {
  let includeProjectLicense;
  return {
    name: 'distribution-licenses',
    apply: 'build',
    configResolved(config) {
      includeProjectLicense = resolve(config.root) === resolve(project);
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'third-party-licenses/JavaScript-NOTICES.txt', source: dependencyNotices() });
      if (includeProjectLicense) {
        this.emitFile({ type: 'asset', fileName: 'LICENSE', source: read(join(project, 'LICENSE')) });
      }
    },
  };
}
