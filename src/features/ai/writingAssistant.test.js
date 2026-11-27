import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeHumanizer, detectLanguage, humanizerPromptSummary } from './humanizer.js';
import { WRITING_OPERATIONS, writingOperation, writingSystemPrompt, writingUserText } from './writingAssistantPrompts.js';
import { previewText } from './writingAssistantPreview.js';
import { WritingAssistantController } from './WritingAssistantController.js';
import { tForLocale } from '../../i18n/zh-Hans.js';

const translate = (key, params) => tForLocale('en', key, params);

test('the local scan skips code, images and URLs and keeps word boundaries (HumanizerAnalyzerTests)', () => {
  const chinese = analyzeHumanizer('# 标题\n\n本方案将显著提升团队效率，并确保落地。\n```\n显著提升\n```\n![显著提升](a/显著提升.png)\nhttps://x.test/显著提升');
  assert.equal(chinese.language, 'chinese');
  assert.deepEqual(chinese.findings.map(finding => [finding.line, finding.marker]), [[3, '显著提升'], [3, '确保'], [3, '落地']]);
  assert.equal(chinese.findings[0].startColumn, 5);
  const english = analyzeHumanizer('This pivotal plan will leverage a robust approach across mycleverlandscape and more words here.');
  assert.deepEqual(english.findings.map(finding => finding.marker), ['pivotal', 'leverage', 'robust']);
  const front = analyzeHumanizer('---\ntitle: 显著提升\n---\n$$\n至关重要\n$$\n此外正文内容足够长足够长足够长');
  assert.deepEqual(front.findings.map(finding => finding.line), [7]);
  assert.equal(detectLanguage('short'), 'unknown');
  assert.equal(detectLanguage('中文中文中文中文中文 and some English words here too for mixing'), 'mixed');
});

test('selection scans report whole-document positions and the prompt summary lists the first findings', () => {
  const analysis = analyzeHumanizer('xx 此外的内容是这样的长句子测试\n总之', 5, 3);
  assert.deepEqual(analysis.findings.map(f => [f.line, f.startColumn, f.endColumn]), [[5, 6, 8], [6, 1, 3]]);
  assert.equal(humanizerPromptSummary({ language: 'english', findings: [] }),
    'Detected language: primarily English. Local rule scan found no high-confidence AI-like markers.');
  assert.match(humanizerPromptSummary(analysis), /^Detected language: .*\nLocal rule scan findings:\n- Line 5, column 6: \[transition\] 此外 — /);
});

test('prompts keep the original guidance (WritingAssistantPromptBuilderAdditionalTests)', () => {
  for (const operation of WRITING_OPERATIONS) {
    const prompt = writingSystemPrompt(operation.id);
    assert.match(prompt, /audience is a general reader; style is the style implied by the source text/, operation.id);
    if (operation.report) assert.match(prompt, /Do not rewrite/, operation.id);
    else assert.match(prompt, /Output only/, operation.id);
  }
  assert.match(writingSystemPrompt('markdownFormat'), /Do not include Unicode emojis/);
  assert.match(writingSystemPrompt('markdownFormat', { allowsEmojis: true }), /Add a small number of appropriate emojis/);
  const xhs = writingSystemPrompt('humanizeXiaohongshuFormat', { allowsEmojis: true, language: 'chinese' });
  assert.ok(['[微笑R]', '[哇R]', '[种草R]', 'Do not use Unicode emojis', 'legal or otherwise serious', 'Xiaohongshu layout goals:',
    'Detected source language: primarily Chinese'].every(text => xhs.includes(text)));
  assert.ok(!xhs.includes('technical, or otherwise serious'));
  assert.ok(!writingSystemPrompt('xiaohongshuFormat').includes('[微笑R]'));

  assert.equal(WRITING_OPERATIONS.length, 23);
});

test('user messages wrap the source, the humanizer analysis and draft requests like the original', () => {
  assert.equal(writingUserText(writingOperation('clarity'), { sourceText: ' a ' }), '<text>\n a \n</text>');
  assert.equal(writingUserText(writingOperation('humanize'), { sourceText: 'x', analysisSummary: 'S' }),
    '<local-humanizer-analysis>\nS\n</local-humanizer-analysis>\n\n<text>\nx\n</text>');
  const email = writingOperation('draftEmail');
  assert.equal(writingUserText(email, { sourceText: '', draftRequest: '' }), 'Create a useful first draft.');
  assert.equal(writingUserText(email, { sourceText: ' notes ', draftRequest: '' }), '<text>\nnotes\n</text>');
  assert.equal(writingUserText(email, { sourceText: '', draftRequest: ' ask ' }), 'User request:\nask');
  assert.equal(writingUserText(email, { sourceText: 'n', draftRequest: 'ask' }), 'User request:\nask\n\nSource notes:\n<text>\nn\n</text>');
  const preview = previewText(`${'x'.repeat(150)}\nshort`);
  assert.equal(preview.text, `${'x'.repeat(140)} ...\nshort`);
  assert.equal(preview.truncated, true);
});

function fixture({ text = '此外，我们需要深入探讨。\n第二行', selection = null, reply = 'NEW' } = {}) {
  let value = text;
  const buffer = { getValue: () => value, isDisposed: () => false, getLanguageId: () => 'markdown',
    getOffsetAt: ({ lineNumber, column }) => value.split('\n').slice(0, lineNumber - 1).reduce((sum, line) => sum + line.length + 1, 0) + column - 1,
    replaceUndoable(next) { value = next; } };
  const entry = { buffer, metadata: { id: 'doc', name: 'n.md', readOnlyInEditor: false } };
  const session = { activeId: 'doc', entries: new Map([['doc', entry]]), autoSavePauseCount: 0 };
  const editor = { getSelections: () => selection ? [selection] : [], getPosition: () => null };
  const split = { resolveTarget: id => ({ documentId: id, model: buffer, editor }) };
  const notices = [], requests = [], published = [], copied = [];
  const ai = { ensureKey: async () => ({ hasKey: true }), confirmRun: async () => true };
  const controller = new WritingAssistantController({ session, split, ai, translate,
    notify: (key, params, type) => notices.push({ key, type }), decorations: { publish: (id, findings) => published.push([id, findings.length]) },
    platform: { aiComplete: async request => { requests.push(request); return { text: ` ${reply} ` }; }, cancelAiRequest: async () => {} },
    writeClipboard: async text => copied.push(text) });
  return { controller, buffer, notices, requests, published, copied, get text() { return value; } };
}

test('replace previews apply only to the selection (fixing the original D1) and reports can be copied', async () => {
  const selection = { startLineNumber: 2, startColumn: 1, endLineNumber: 2, endColumn: 4 };
  const f = fixture({ selection });
  assert.equal(f.controller.open(), true);
  assert.equal(f.controller.getSnapshot().input, '第二行');
  await f.controller.run('clarity');
  assert.equal(f.requests[0].userText, '<text>\n第二行\n</text>');
  assert.equal(f.controller.getSnapshot().result.title, 'Improve Clarity (Selection)');
  await f.controller.apply();
  assert.equal(f.text, '此外，我们需要深入探讨。\nNEW');
  assert.equal(f.controller.getSnapshot().open, false);

  const report = fixture({ reply: 'REPORT' });
  report.controller.open();
  await report.controller.run('feedback');
  assert.equal(report.controller.getSnapshot().result.mode, 'report');
  await report.controller.copy();
  assert.deepEqual(report.copied, ['REPORT']);
});

test('humanizer runs publish local findings first; layout operations need Pro', async () => {
  const f = fixture();
  f.controller.open();
  await f.controller.run('humanize');
  assert.deepEqual(f.published.at(-1), ['doc', 2]);
  assert.match(f.requests[0].userText, /^<local-humanizer-analysis>\nDetected language/);
  assert.match(f.requests[0].systemPrompt, /Detected source language/);

  const layout = fixture();
  layout.controller.open();
  await layout.controller.run('markdownFormat');
  assert.equal(layout.requests.length, 1);
});
