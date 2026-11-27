import { BookOpen, Database, FileCode2, FileCog, FileJson, FileText, SquareTerminal } from 'lucide-react';
import { languageForName } from '../features/editor/languageCatalog.js';

const config = [FileCog, '--script'];
const json = [FileJson, '--edit'];
const markdown = [BookOpen, '--file'];
const terminal = [SquareTerminal, '--tab-color'];
const code = [FileCode2, '--edit'];
const byLanguage = {
  plaintext: [FileText, '--file-icon'], markdown, mdx: markdown, json, json5: json,
  yaml: config, ini: config, hcl: config, sql: [Database, '--script'],
  shell: terminal, bat: terminal, powershell: terminal,
};

export function DocumentIcon({ name, size = 14 }) {
  const [Icon, tint] = byLanguage[languageForName(name)] ?? code;
  return <Icon className="document-icon" size={size} strokeWidth={1.7} aria-hidden="true"
    style={{ '--document-tint': `var(${tint})` }} />;
}
