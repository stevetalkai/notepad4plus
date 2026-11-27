import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeScriptResult, translateScriptResult, hasScriptReport, scriptModifiedText } from './scriptResultOperations.js';
import { scriptReportText } from './scriptReportText.js';
import { t } from '../../i18n/zh-Hans.js';
import { resultOf, diagnosticOf } from './scriptTestSupport.js';

test('failure result may still supply replacement and duplicate diagnostics remain ordered', () => {
  const result = normalizeScriptResult(resultOf({ status: 'failure', diagnostics: [diagnosticOf(), diagnosticOf({ line: 2 })] }));
  assert.equal(result.shouldApplyText, true); assert.equal(result.diagnostics.length, 2);
  assert.equal(result.diagnostics[0].id, result.diagnostics[1].id); assert.ok(hasScriptReport(result));
  assert.equal(scriptModifiedText(result, { text: 'original', selection: false }), 'new');
});

test('selection diagnostics shift first-line columns only and text uses UTF16 offsets', () => {
  const result = normalizeScriptResult(resultOf({ text: 'X', diagnostics: [diagnosticOf(), diagnosticOf({ line: 2 })] }));
  const input = { selection: true, selectionRange: { startLineNumber: 3, startColumn: 4 }, text: '前😀后', startOffset: 1, endOffset: 3 };
  const shifted = translateScriptResult(result, input);
  assert.deepEqual(shifted.diagnostics.map(d => [d.line, d.startColumn, d.endColumn]), [[3, 4, 5], [4, 1, 2]]);
  assert.equal(scriptModifiedText(shifted, input), '前X后'); assert.equal(result.diagnostics[0].line, 1);
});

test('translated safe integer overflow is explicitly rejected', () => {
  const result = normalizeScriptResult(resultOf({ diagnostics: [diagnosticOf({ line: Number.MAX_SAFE_INTEGER })] }));
  assert.throws(() => translateScriptResult(result, { selection: true, selectionRange: { startLineNumber: 2, startColumn: 1 } }), e => e.code === 'scriptUnsafeNumber');
});

test('report appears for actual content, not every transform or empty copy string', () => {
  assert.equal(hasScriptReport(normalizeScriptResult(resultOf({ copyText: '' }))), false);
  for (const fields of [{ summary: { title: 'title', detail: 'detail' } }, { logs: ['log'] }, { copyText: 'copy' }, { diagnostics: [diagnosticOf()] }]) {
    assert.equal(hasScriptReport(normalizeScriptResult(resultOf(fields))), true);
  }
  const report = normalizeScriptResult(resultOf({ summary: { title: 'title', detail: 'detail' }, diagnostics: [diagnosticOf({ excerpt: 'source' })], copyText: 'copy', logs: ['[log] message'] }));
  const text = scriptReportText({ result: report });
  assert.ok(text.startsWith(t('app.script_results_placeholder', { mode: t('app.transform') })));
  assert.ok(text.includes('title\ndetail') && text.includes('copy') && text.includes('source'));
  assert.ok(text.includes(t('app.line_placeholder_col_placeholder', { line: 1, start: 1, end: 2 })));
  assert.ok(!text.includes('[log] message'));
});

test('malformed native fields cannot become success or silently null numeric positions', () => {
  for (const fields of [{ status: 'unknown' }, { shouldApplyText: 'true' }, { mode: 'analyze' }, { logs: [1] },
    { diagnostics: [diagnosticOf({ line: Infinity })] }, { diagnostics: [diagnosticOf({ endColumn: Number.MAX_SAFE_INTEGER + 1 })] }]) {
    assert.throws(() => normalizeScriptResult(resultOf(fields)), e => e.code === 'scriptInvalidResult');
  }
});

test('normalized result is independent of reply objects and immutable', () => {
  const raw = resultOf({ diagnostics: [diagnosticOf()], logs: ['original'], summary: { title: 'summary' } });
  const result = normalizeScriptResult(raw); raw.logs[0] = 'mutated'; raw.diagnostics[0].message = 'mutated';
  assert.equal(result.logs[0], 'original'); assert.equal(result.diagnostics[0].message, 'message');
  assert.throws(() => { result.summary.title = 'mutated'; }, TypeError);
});
