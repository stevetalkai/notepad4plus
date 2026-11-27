import { ArrowDown, ArrowDownToLine, ArrowLeft, ArrowLeftRight, ArrowRight, ArrowRightToLine, ArrowUp,
  ArrowUpDown, BookOpen, Braces, Calendar, CaseSensitive, Code2, CornerDownLeft, Eraser, FileText,
  Hash, Inbox, KeyRound, Link, List, ListCollapse, ListOrdered, Mail, Minimize2, Network,
  Quote, Repeat2, Settings, Shuffle, Sparkles, SquareDashed, TextAlignStart, TextCursorInput,
  Unlock, UserRound, XCircle } from 'lucide-react';
import './scriptLibraryUi.css';

// SF Symbols have no Windows/Linux equivalent. Keep main's action meaning,
// category colors and badge geometry using the existing icon package.
const categoryMetadata = {
  user: [UserRound, 'violet'], general: [Sparkles, 'teal'], extract: [Inbox, 'amber'],
  encodeDecode: [KeyRound, 'rose'], namingStyle: [CaseSensitive, 'violet'],
  cjkTypography: [BookOpen, 'green'], lineOps: [List, 'amber'], markdown: [FileText, 'blue'],
};
const colors = { violet: 'rgb(50% 36% 94%)', blue: 'rgb(28% 52% 95%)', teal: 'rgb(20% 68% 80%)',
  green: 'rgb(25% 72% 40%)', amber: 'rgb(96% 60% 20%)', rose: 'rgb(94% 34% 54%)' };
const icons = {
  'trim-trailing-whitespace': Eraser, 'normalize-eol': CornerDownLeft, 'remove-empty-lines': ListCollapse,
  'split-items-into-lines': List, 'collapse-blank-lines': ArrowDownToLine, 'remove-utf8-bom': XCircle,
  'xiaohongshu-copy-cleanup': Sparkles, 'ensure-final-newline': CornerDownLeft,
  'tabs-to-2-spaces': TextAlignStart, 'tabs-to-4-spaces': TextAlignStart, 'leading-4-spaces-to-tabs': ArrowRightToLine,
  'deduplicate-lines-keep-order': SquareDashed, 'sort-lines-asc': ArrowUpDown, 'sort-lines-desc': ArrowDown,
  'reverse-lines': ArrowUpDown, 'number-lines': ListOrdered, 'prefix-lines': TextCursorInput, 'shuffle-lines': Shuffle,
  'json-format-pretty': Braces, 'json-minify': Minimize2, 'to-uppercase': ArrowUp, 'to-lowercase': ArrowDown,
  'url-encode': Link, 'url-decode': Link, 'base64-encode': TextCursorInput, 'base64-decode': Unlock,
  'html-encode': Code2, 'html-decode': Code2, 'unicode-escape': CaseSensitive, 'unicode-unescape': CaseSensitive,
  'extract-urls': Link, 'extract-emails': Mail, 'extract-numbers': Hash, 'extract-ips': Network,
  'extract-chinese': BookOpen, 'extract-dates': Calendar, 'snake-to-camel': ArrowRight, 'camel-to-snake': ArrowLeft,
  'kebab-to-camel': Repeat2, 'camel-to-kebab': ArrowLeftRight, 'fullwidth-to-halfwidth': ArrowLeftRight,
  'halfwidth-to-fullwidth': ArrowLeftRight, 'normalize-cjk-punctuation': BookOpen,
  'smart-quotes-to-straight': Quote, 'wrap-code-fence': Code2, 'strip-markdown': FileText,
};
function accentFor(plugin) {
  const id = plugin.id;
  if (id.includes('extract-')) return 'amber';
  if (['base64', 'html', 'unicode', 'url-'].some(value => id.includes(value))) return 'rose';
  if (['json', 'markdown', 'wrap-code-fence'].some(value => id.includes(value))) return 'blue';
  if (['cjk', 'chinese', 'fullwidth', 'halfwidth', 'smart-quotes'].some(value => id.includes(value))) return 'green';
  if (['sort-', 'deduplicate', 'shuffle', 'reverse-lines', 'number-lines', 'prefix-lines', 'split-items'].some(value => id.includes(value))) return 'amber';
  if (['camel', 'snake', 'kebab'].some(value => id.includes(value))) return 'violet';
  if (['tabs-', 'spaces'].some(value => id.includes(value))) return 'blue';
  if (id.includes('xiaohongshu')) return 'rose';
  return (categoryMetadata[plugin.category] ?? categoryMetadata.general)[1];
}

export function ScriptPluginBadge({ plugin, size = 22 }) {
  const Icon = icons[plugin.id.replace(/^builtin\./, '')] ?? (plugin.editable ? Settings : (categoryMetadata[plugin.category] ?? categoryMetadata.general)[0]);
  return <span className={`script-plugin-badge ${plugin.isEnabled === false ? 'is-disabled' : ''}`} aria-hidden="true"
    style={{ width: size, height: size, borderRadius: size * .24, '--script-plugin-accent': colors[accentFor(plugin)] }}>
    <Icon size={size * .48} strokeWidth={2} />
  </span>;
}

export function ScriptCategoryIcon({ category }) {
  const [Icon, accent] = categoryMetadata[category] ?? categoryMetadata.general;
  return <Icon size={12} aria-hidden="true" style={{ color: colors[accent] }} />;
}
