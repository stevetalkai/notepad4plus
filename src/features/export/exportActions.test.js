import test from 'node:test';
import assert from 'node:assert/strict';
import { createExportActions } from './exportActions.js';
import { exportPreparation, LARGE_DOCUMENT_WARNING_LENGTH } from './exportLimits.js';
import { buildPlainHTMLExportDocument } from './plainExportDocument.js';
import { exportFailureMessage } from './exportMessages.js';
import { confirmExportWatermark, WATERMARK_NOTICE_KEY } from './exportWatermark.js';
import { withPdfWatermark } from './printDocuments.js';
import { t, tForLocale } from '../../i18n/zh-Hans.js';

const translate = (key, params) => tForLocale('en', key, params);
const model = (text, language = 'plaintext') => ({ getValue: () => text, getLanguageId: () => language, isDisposed: () => false });
const entry = ({ id = 'doc', name = 'notes.txt', path = null, text = 'a < b & c', language, readOnlyInEditor = false } = {}) =>
  ({ buffer: model(text, language), metadata: { id, name, path, readOnlyInEditor, eol: 'LF' } });

function fixture(entries, { answers = [], platform = {} } = {}) {
  const notices = [], dialogs = [], calls = [];
  const session = { entries: new Map(entries.map(item => [item.metadata.id, item])) };
  const actions = createExportActions({ session, translate,
    show: async dialog => { dialogs.push(dialog); return answers.shift() ?? 'cancel'; },
    notify: (key, params = {}, type = 'success') => notices.push({ key, params, type }),
    getLocale: () => 'en',
    buildMarkdown: async ({ title, text, watermarkText = '' }) => `<html><body><md title="${title}" mark="${watermarkText}">${text}</md></body></html>`,
    print: async html => { calls.push(['print', html]); },
    platform: {
      exportHtml: async request => { calls.push(['html', request]); return { cancelled: false, fileName: 'notes.html', directory: '/out' }; },
      exportPdf: async request => { calls.push(['pdf', request]); return { cancelled: false, fileName: 'notes.pdf', directory: '/out' }; },
      exportLongImage: async request => { calls.push(['long', request]); return { cancelled: false, fileName: 'notes.png', directory: '/out' }; },
      ...platform,
    } });
  return { actions, notices, dialogs, calls };
}

test('plain documents export as an escaped titled page and report the written location', async () => {
  const f = fixture([entry()]);
  assert.equal(await f.actions.handle('export-html', 'doc'), true);
  const [[kind, request]] = f.calls;
  assert.equal(kind, 'html');
  assert.equal(request.title, 'notes.txt');
  assert.match(request.html, /<h2>notes\.txt<\/h2>\n {4}<pre>a &lt; b &amp; c<\/pre>/);
  assert.deepEqual(f.notices, [{ key: 'app.exported_to_location_placeholder', params: { name: 'notes.html', directory: '/out' }, type: 'success' }]);
  assert.equal(await f.actions.handle('save', 'doc'), false, 'other actions are not exports');
});

test('Markdown exports render the live editor text and cancelled panels stay silent', async () => {
  const f = fixture([entry({ name: 'notes.md', text: '# Title', language: 'markdown' })],
    { platform: { exportHtml: async request => { f.calls.push(request); return { cancelled: true }; } } });
  await f.actions.handle('export-html', 'doc');
  assert.equal(f.calls[0].html, '<html><body><md title="notes.md" mark=""># Title</md></body></html>');
  assert.deepEqual(f.notices, []);
});

test('native refusals and failures become the original toasts', async () => {
  const failed = fixture([entry()], { platform: { exportHtml: async () => { throw { code: 'exportFailed', detail: 'disk full' }; } } });
  await failed.actions.handle('export-html', 'doc');
  assert.deepEqual(failed.notices, [{ key: 'app.export_failed_placeholder', params: { detail: 'disk full' }, type: 'error' }]);
});

test('preparation rejects view-only images and too large text, and confirms large rendered exports', () => {
  assert.deepEqual(exportPreparation(entry({ name: 'p.png', readOnlyInEditor: true }), 'html', '', 'en', translate),
    { failure: { key: 'app.export_unsupported_current_file_type', params: {} } });
  assert.deepEqual(exportPreparation(entry({ name: 'p.svg' }), 'html', '', 'en', translate).failure.key,
    'app.export_unsupported_current_file_type', 'editable SVG is still an image preview');
  const large = exportPreparation(entry(), 'html', 'x'.repeat(20 * 1024 * 1024 + 1), 'en', translate);
  assert.deepEqual(large.failure.params, { format: 'HTML', count: '20,971,521', limit: '20,971,520' });
  assert.deepEqual(exportPreparation(entry(), 'html', 'x'.repeat(LARGE_DOCUMENT_WARNING_LENGTH + 1), 'en', translate), {});
  const pdf = exportPreparation(entry(), 'pdf', 'x'.repeat(LARGE_DOCUMENT_WARNING_LENGTH + 1), 'en', translate);
  assert.equal(pdf.confirm.approveLabel, 'Continue Export');
  assert.match(pdf.confirm.message, /^PDF export will process about 2,097,153 characters from "notes\.txt"/);
});

test('a declined large-document confirmation reports the cancel; one export runs at a time', async () => {
  const text = 'x'.repeat(20 * 1024 * 1024 + 1);
  const f = fixture([entry({ text })]);
  await f.actions.handle('export-html', 'doc');
  assert.equal(f.notices[0].type, 'error');
  let release;
  const slow = fixture([entry()], { platform: { exportHtml: () => new Promise(resolve => { release = resolve; }) } });
  const first = slow.actions.handle('export-html', 'doc');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(await slow.actions.handle('export-html', 'doc'), true);
  release({ cancelled: true });
  await first;
  assert.deepEqual(slow.notices, []);
});

test('plain export watermark keeps only unreserved characters unencoded like the Swift page', () => {
  const html = buildPlainHTMLExportDocument({ title: 't', text: '', watermarkText: ' notePad++++ Free ' });
  assert.match(html, /<body class="markdown-export-has-watermark">/);
  assert.match(html, /url\('data:image\/svg\+xml;charset=UTF-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww\.w3\.org/);
  assert.match(html, /notePad%2B%2B%2B%2B%20Free%3C%2Ftext%3E/);
  assert.doesNotMatch(buildPlainHTMLExportDocument({ title: 't', text: '' }), /watermark"/);
});

test('the watermark notice is remembered only after continuing with the checkbox', async () => {
  const values = new Map();
  const store = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  let shown = 0;
  const show = answer => async () => { shown++; return answer; };
  assert.equal(await confirmExportWatermark({ show: show('learn-more'), store }), 'cancel');
  assert.equal(await confirmExportWatermark({ show: show('cancel'), store }), 'cancel');
  assert.equal(await confirmExportWatermark({ show: show('continue'), store }), 'continue');
  assert.equal(values.has(WATERMARK_NOTICE_KEY), false);
  assert.equal(await confirmExportWatermark({ show: show('continue-hide'), store }), 'continue');
  assert.equal(values.get(WATERMARK_NOTICE_KEY), 'true');
  assert.equal(await confirmExportWatermark({ show: show('cancel'), store }), 'continue');
  assert.equal(shown, 4);
});

test('free PDF exports ask about the watermark first and stamp every page footer', async () => {
  const markdown = entry({ name: 'notes.md', path: '/x/notes.md', text: '# T', language: 'markdown' });
  const cancelled = fixture([markdown], { answers: ['cancel'] });
  await cancelled.actions.handle('export-pdf', 'doc');
  assert.deepEqual(cancelled.dialogs.map(({ type }) => type), ['export-watermark']);
  assert.deepEqual([cancelled.calls, cancelled.notices], [[], []], 'cancelling the notice is silent');

  const free = fixture([markdown], { answers: ['continue'] });
  await free.actions.handle('export-pdf', 'doc');
  const [[, request]] = free.calls;
  assert.deepEqual(request.margins, { top: 36, right: 42, bottom: 36, left: 42 });
  assert.equal(request.documentId, 'doc');
  assert.match(request.html, /<md title="notes\.md" mark=""># T<\/md>[\s\S]*class="notepad-pdf-watermark" aria-hidden="true">notePad\+\+\+\+ Free<\/div>\n<\/body>/);
  assert.equal(free.notices[0].key, 'app.exported_to_location_placeholder');
});

test('plain text PDF exports apply the watermark and keep the AppKit page layout', async () => {
  const f = fixture([entry({ text: 'x < y' })], { answers: ['continue'] });
  await f.actions.handle('export-pdf', 'doc');
  const [[, request]] = f.calls;
  assert.deepEqual(f.dialogs.map(({ type }) => type), ['export-watermark']);
  assert.deepEqual(request.margins, { top: 36, right: 48, bottom: 36, left: 48 });
  assert.match(request.html, /<body><pre>x &lt; y<\/pre>/);
  assert.match(request.html, /class="notepad-pdf-watermark" aria-hidden="true">notePad\+\+\+\+ Free<\/div>/);
  assert.doesNotMatch(request.html, /<h2>|<h1>/, 'plain PDF has no title line');
});

test('printing sends the titled source text, even for Markdown, without size limits or a watermark', async () => {
  const f = fixture([entry({ name: 'a.md', text: '# <T>', language: 'markdown' })]);
  await f.actions.handle('print', 'doc');
  const [[kind, html]] = f.calls;
  assert.equal(kind, 'print');
  assert.match(html, /@page \{ margin: 36pt; \}/);
  assert.match(html, /<h1>a\.md<\/h1><pre># &lt;T&gt;<\/pre>/);
  assert.deepEqual([f.dialogs, f.notices], [[], []]);
  const failed = fixture([entry()], { platform: {} });
  failed.actions = createExportActions({ session: { entries: new Map([['doc', entry()]]) }, translate, show: async () => 'cancel',
    notify: (key, params, type) => failed.notices.push({ key, params, type }), getLocale: () => 'en',
    print: async () => { throw new Error('no printer'); } });
  await failed.actions.handle('print', 'doc');
  assert.deepEqual(failed.notices, [{ key: 'app.print_failed_placeholder', params: { detail: 'no printer' }, type: 'error' }]);
});

test('the PDF footer is inserted before the closing body tag only when a watermark is requested', () => {
  assert.equal(withPdfWatermark('<body>a</body>', ''), '<body>a</body>');
  assert.match(withPdfWatermark('<body>a</body>', ' <Free> '), /^<body>a<style>[\s\S]*>&lt;Free&gt;<\/div>\n<\/body>$/);
  assert.match(withPdfWatermark('no body', 'W'), /^no body<style>/);
});

test('Markdown and plain text long images carry the tiled watermark', async () => {
  const markdown = entry({ name: 'n.md', text: '# T', language: 'markdown' });
  const free = fixture([markdown], { answers: ['continue'] });
  await free.actions.handle('export-long-image', 'doc');
  assert.deepEqual(free.calls, [['long', { documentId: 'doc', locale: 'en', title: 'n.md',
    html: '<html><body><md title="n.md" mark="notePad++++ Free"># T</md></body></html>' }]]);
  const plain = fixture([entry({ text: 'plain' })], { answers: ['continue'] });
  await plain.actions.handle('export-long-image', 'doc');
  assert.match(plain.calls[0][1].html, /class="markdown-export-watermark"/);
  assert.match(plain.calls[0][1].html, /<h2>notes\.txt<\/h2>\n {4}<pre>plain<\/pre>/);
  const declined = fixture([entry()], { answers: ['continue'], platform: { exportLongImage: async () => ({ cancelled: true, declined: true }) } });
  await declined.actions.handle('export-long-image', 'doc');
  assert.deepEqual(declined.notices.map(({ key, type }) => [key, type]), [['app.operation_canceled', 'warning']]);
});

test('native long image failures use the original messages', () => {
  assert.equal(exportFailureMessage({ code: 'markdownLongImageEmpty', detail: '' }), t('app.markdown_long_image_empty'));
  assert.equal(exportFailureMessage({ code: 'markdownLongImageMissingOutput', detail: '' }), t('app.markdown_long_image_missing_output'));
  const tall = exportFailureMessage({ code: 'markdownLongImageTooTall', detail: '48001' });
  assert.ok(/48.?001/.test(tall) && /48.?000/.test(tall), tall);
});

