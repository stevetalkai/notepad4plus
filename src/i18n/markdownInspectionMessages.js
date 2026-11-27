// Adapt fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0's
// WebApp/src/markdown/inspectionLocalization.js to application translations.
const prefix = 'app.' + 'markdown_inspection_';
const checkIDs = ['structure', 'headings', 'links', 'images', 'tables', 'references',
  'code', 'frontmatter', 'localResources'];
const issueCodes = ['document-null-character', 'heading-empty', 'heading-level-skip',
  'heading-duplicate', 'link-empty', 'link-anchor-missing', 'image-alt-missing',
  'image-url-empty', 'table-column-count', 'reference-duplicate', 'reference-undefined',
  'code-language-missing', 'code-fence-unclosed', 'frontmatter-unclosed',
  'frontmatter-duplicate-key', 'local-resource-invalid', 'local-resource-forbidden'];
const snake = value => value.replace(/[A-Z]/g, char => `_${char.toLowerCase()}`).replaceAll('-', '_');

export function createMarkdownInspectionMessages(t) {
  const label = (name, params) => t(prefix + snake(name), params);
  const messages = {};
  for (const field of ['title', 'runningTitle', 'completeTitle', 'progressLabel',
    'completedWithoutIssues', 'skipped', 'failed', 'pending', 'running', 'reportClean',
    'detailTitle', 'noFindings', 'rerun']) messages[field] = label(field);
  messages.close = t('app.close');
  messages.issueCount = count => label(`issueCount${count === 1 ? '_one' : ''}`, { count });
  messages.completedWithIssues = count => label(`completedWithIssues${count === 1 ? '_one' : ''}`, { count });
  messages.reportSummary = (errors, warnings, info) => label('reportSummary', { errors, warnings, info });
  messages.formatLine = line => label('formatLine', { line });
  messages.severity = Object.fromEntries(['error', 'warning', 'info']
    .map(value => [value, label(`severity_${value}`)]));
  messages.checks = Object.fromEntries(checkIDs.map(id => [id, label(`check_${id}`)]));
  messages.issueMessage = issue => {
    const code = issue?.code || '';
    const values = issue?.values || {};
    if (code === 'local-resource-missing') {
      return label(`issue_${code}_${values.kind === 'image' ? 'image' : 'file'}`, values);
    }
    return issueCodes.includes(code) ? label(`issue_${code}`, values) : code;
  };
  messages.noteMessage = result => {
    const code = result?.noteCode;
    if (!code) return '';
    if (code === 'local-resource-unavailable') return label(`note_${code}`);
    if (code === 'local-resource-partial') {
      return label(`note_${code}`, { count: result.noteValues?.count || 0 });
    }
    return code;
  };
  return messages;
}
