// Fixed main HumanizerAnalyzer (HumanizerRuleCatalog.swift): a local scan
// for AI-like wording that skips front matter, code fences, block math and
// masks inline code, images, URLs and file paths. Columns are UTF-16 based.
const MAX_FINDINGS = 200;

const CHINESE = [
  ['zh-ai-1', '至关重要', 'aiMarker'], ['zh-ai-2', '深入探讨', 'aiMarker'], ['zh-ai-3', '值得注意的是', 'transition'],
  ['zh-ai-4', '此外', 'transition'], ['zh-ai-5', '总之', 'structure'], ['zh-ai-6', '显著提升', 'marketing'],
  ['zh-ai-7', '全面', 'vague'], ['zh-ai-8', '确保', 'vague'], ['zh-ai-9', '赋能', 'marketing'], ['zh-ai-10', '打造', 'marketing'],
  ['zh-ai-11', '生态', 'marketing'], ['zh-ai-12', '闭环', 'marketing'], ['zh-ai-13', '落地', 'marketing'], ['zh-ai-14', '格局', 'vague'],
  ['zh-ai-15', '充满活力', 'marketing'], ['zh-ai-16', '无缝', 'marketing'], ['zh-ai-17', '深度', 'vague'], ['zh-ai-18', '场景化', 'marketing'],
  ['zh-ai-19', '持续优化', 'vague'], ['zh-ai-20', '关键举措', 'vague'], ['zh-ai-21', '核心能力', 'vague'], ['zh-ai-22', '全方位', 'vague'],
  ['zh-ai-23', '多维度', 'vague'], ['zh-ai-24', '系统性', 'vague'], ['zh-ai-25', '助力', 'marketing'],
].map(([id, marker, category]) => ({ id, marker, category, boundary: false }));

const ENGLISH = [
  ['en-ai-1', 'delve', 'aiMarker', true], ['en-ai-2', 'crucial', 'aiMarker', true], ['en-ai-3', 'vital', 'aiMarker', true],
  ['en-ai-4', 'showcase', 'marketing', true], ['en-ai-5', 'elevate', 'marketing', true], ['en-ai-6', 'seamless', 'marketing', true],
  ['en-ai-7', 'robust', 'vague', true], ['en-ai-8', 'dynamic', 'vague', true], ['en-ai-9', 'transformative', 'marketing', true],
  ['en-ai-10', 'tapestry', 'aiMarker', true], ['en-ai-11', 'landscape', 'vague', true], ['en-ai-12', 'realm', 'aiMarker', true],
  ['en-ai-13', 'leverage', 'marketing', true], ['en-ai-14', 'unlock', 'marketing', true], ['en-ai-15', 'foster', 'vague', true],
  ['en-ai-16', 'moreover', 'transition', true], ['en-ai-17', 'furthermore', 'transition', true],
  ['en-ai-18', 'in conclusion', 'structure', false], ['en-ai-19', 'it is important to note', 'structure', false],
  ['en-ai-20', "in today's", 'structure', false], ['en-ai-21', 'game-changer', 'marketing', false],
  ['en-ai-22', 'cutting-edge', 'marketing', false], ['en-ai-23', 'holistic', 'vague', true], ['en-ai-24', 'nuanced', 'vague', true],
  ['en-ai-25', 'pivotal', 'aiMarker', true],
].map(([id, marker, category, boundary]) => ({ id, marker, category, boundary }));

const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
const PATTERNS = new Map([...CHINESE, ...ENGLISH].map(rule => [rule.id,
  new RegExp(rule.boundary ? `\\b${escapeRegex(rule.marker)}\\b` : escapeRegex(rule.marker), 'gi')]));

// NSRegularExpression's \w includes every letter and digit, not only ASCII.
const MASKS = [/`[^`]*`/gi, /!\[[^\]]*\]\([^)]*\)/gi, /<img\b[^>]*>/gi, /https?:\/\/\S+/gi, /file:\/\/\S+/gi,
  /[\p{L}\p{M}\p{N}_./~-]+\.(?:png|jpe?g|gif|webp|svg|pdf|mp4|mov|avi|heic|heif)/giu];

export const LANGUAGE_DESCRIPTIONS = Object.freeze({ chinese: 'primarily Chinese', english: 'primarily English',
  mixed: 'mixed Chinese and English', unknown: 'unknown or too short to classify' });

const horizontalTrim = value => value.replace(/^[\p{Zs}\t]+|[\p{Zs}\t]+$/gu, '');

function maskLine(line) {
  return MASKS.reduce((masked, pattern) => masked.replace(pattern, match => ' '.repeat(match.length)), line);
}

/** Lines to scan with their index, after skipping non-prose blocks. */
function proseLines(text) {
  const lines = text.split('\n');
  const output = [];
  let frontMatter = false, fence = null, blockMath = false;
  lines.forEach((line, index) => {
    const trimmed = horizontalTrim(line);
    if (index === 0 && trimmed === '---') { frontMatter = true; return; }
    if (frontMatter) { if (index > 0 && (trimmed === '---' || trimmed === '...')) frontMatter = false; return; }
    if (fence) { if (trimmed.startsWith(fence)) fence = null; return; }
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) { fence = trimmed.slice(0, 3); return; }
    if (trimmed.startsWith('$$')) {
      if ([...trimmed].length > 2 && trimmed.endsWith('$$')) return;
      blockMath = !blockMath; return;
    }
    if (trimmed === '\\[') { blockMath = !blockMath; return; }
    if (blockMath) { if (trimmed.endsWith('$$') || trimmed === '\\]') blockMath = false; return; }
    const masked = maskLine(line);
    if (masked.trim()) output.push({ index, line, masked });
  });
  return output;
}

export function detectLanguage(text) {
  let chinese = 0, latin = 0;
  for (const character of text) {
    const code = character.codePointAt(0);
    if (code >= 0x4E00 && code <= 0x9FFF) chinese += 1;
    else if ((code >= 0x41 && code <= 0x5A) || (code >= 0x61 && code <= 0x7A)) latin += 1;
  }
  if (chinese < 8 && latin < 20) return 'unknown';
  if (chinese > 0 && latin > 0 && Math.min(chinese, latin) / Math.max(chinese, latin) > 0.18) return 'mixed';
  return chinese >= latin ? 'chinese' : 'english';
}

const rulesFor = language => language === 'chinese' ? CHINESE : language === 'english' ? ENGLISH : [...CHINESE, ...ENGLISH];

/**
 * `{ language, findings }`; a selection passes its first line and column so
 * findings use whole-document positions.
 */
export function analyzeHumanizer(text, startingLine = 1, startingColumn = 1) {
  const lines = proseLines(text);
  const language = detectLanguage(lines.map(item => item.masked).join('\n'));
  const findings = [];
  const finish = () => {
    const seen = new Set();
    const unique = findings.filter(finding => !seen.has(finding.id) && seen.add(finding.id));
    return { language, findings: unique.sort((a, b) => a.line - b.line || a.startColumn - b.startColumn) };
  };
  if (!text) return { language, findings: [] };
  for (const { index, line, masked } of lines) {
    for (const rule of rulesFor(language)) {
      const pattern = PATTERNS.get(rule.id);
      pattern.lastIndex = 0;
      for (const match of masked.matchAll(pattern)) {
        const offset = index === 0 ? Math.max(startingColumn - 1, 0) : 0;
        const startColumn = match.index + 1 + offset, endColumn = match.index + match[0].length + 1 + offset;
        const line_ = startingLine + index;
        const excerpt = line.slice(Math.max(0, match.index - 24), Math.min(line.length, match.index + match[0].length + 24)).trim();
        findings.push({ id: `${line_}-${startColumn}-${endColumn}-${rule.id}`, line: line_, startColumn, endColumn,
          marker: rule.marker, category: rule.category, excerpt });
        if (findings.length >= MAX_FINDINGS) return finish();
      }
    }
  }
  return finish();
}

/** The `<local-humanizer-analysis>` text sent with humanizer requests. */
export function humanizerPromptSummary({ language, findings }) {
  if (!findings.length) {
    return `Detected language: ${LANGUAGE_DESCRIPTIONS[language]}. Local rule scan found no high-confidence AI-like markers.`;
  }
  const items = findings.slice(0, 30).map(finding =>
    `- Line ${finding.line}, column ${finding.startColumn}: [${finding.category}] ${finding.marker} — ${finding.excerpt}`);
  return `Detected language: ${LANGUAGE_DESCRIPTIONS[language]}.\nLocal rule scan findings:\n${items.join('\n')}`;
}

export const humanizerCategoryKey = category => ({ aiMarker: 'app.humanizer_category.ai_marker', transition: 'app.humanizer_category.transition',
  marketing: 'app.humanizer_category.marketing', vague: 'app.humanizer_category.vague', structure: 'app.humanizer_category.structure' })[category];
