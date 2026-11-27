import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import * as icons from 'lucide-react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as resultOperations from './scriptResultOperations.js';

// Compile and render production components, including their event handlers.
// Modal placement and browser textarea newline normalization need page tests.
const effects = [], clipboardInstalls = [];
const labels = { t: (key, params) => `translated:${key}${params ? `:${Object.values(params).join('|')}` : ''}`,
  errorMessage: error => `failed:${error.code}` };
async function uiModule(file, imports = {}) {
  const source = await readFile(new URL(file, import.meta.url), 'utf8');
  const compiled = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const modules = { react: { ...React, useRef: value => ({ current: value }), useEffect: effect => effects.push(effect) },
    'react/jsx-runtime': jsx, 'lucide-react': icons, '../../i18n/zh-Hans.js': labels,
    './scriptResultOperations.js': resultOperations,
    '../dialogs/useDialogDrag.js': { useDialogDrag: () => ({}) },
    './scriptDemoClipboard.js': { installScriptDemoClipboard: (...args) => {
      clipboardInstalls.push(args); return () => clipboardInstalls.push('removed');
    } }, ...imports };
  const module = { exports: {} };
  new vm.Script(compiled.code, { filename: file }).runInNewContext({ module, exports: module.exports,
    require(name) { if (name.endsWith('.css')) return {}; assert.ok(name in modules, name); return modules[name]; } });
  return module.exports;
}
const textPane = await uiModule('./scriptDemoTextPane.jsx');
const details = await uiModule('./scriptDemoDetails.jsx');
const { ScriptDemoDialog } = await uiModule('./ScriptDemoDialog.jsx', {
  './scriptDemoTextPane.jsx': textPane, './scriptDemoDetails.jsx': details,
  './ScriptPluginBadge.jsx': await uiModule('./ScriptPluginBadge.jsx'),
});
const exec = { status: 'success', mode: 'hybrid', text: 'output', shouldApplyText: true,
  summary: null, diagnostics: [], logs: [], copyText: null };
const summary = { addedLines: 1, removedLines: 1, unchangedLines: 0, changedLines: 2, hasChanges: true };
const state = { open: true, plugin: { id: 'user.script.demo', name: 'app.copy', editable: true,
  category: 'general', isEnabled: true }, scenario: { scriptId: 'user.script.demo', fileName: 'sample.txt', inputText: 'a\r\nb\rc\n' },
  busy: false, openingSample: false, detailTab: 'diff', error: null,
  result: { outputText: '<result>\r\n', executionResult: exec, diffSummary: summary, error: null,
    diffRows: [{ id: 0, kind: 'removed', oldLineNumber: 1, newLineNumber: null, text: '\t<old>' },
      { id: 1, kind: 'added', oldLineNumber: null, newLineNumber: 1, text: '\t<new>' }] } };
const emptyActions = { close() {}, run() {}, selectDetail() {}, openSample() {}, copyOriginal() {}, copyOutput() {}, fail() {} };
const render = (Component, props) => renderToStaticMarkup(React.createElement(Component, props));
const html = patch => render(ScriptDemoDialog, { state: { ...state, ...patch }, actions: emptyActions });
const tags = (text, tag) => text.match(new RegExp(`<${tag}\\b[^>]*>`, 'g')) ?? [];
const disabled = tag => tag.includes('disabled=""');
function all(element, predicate) {
  const matches = predicate(element) ? [element] : [];
  for (const child of React.Children.toArray(element?.props?.children)) matches.push(...all(child, predicate));
  return matches;
}
const ofType = (tree, type) => all(tree, element => element?.type === type);
function dialogTree(patch = {}, actions = emptyActions) {
  const wrapper = ScriptDemoDialog({ state: { ...state, ...patch }, actions, clipboardPlatform: { fixture: true } });
  return wrapper?.type(wrapper.props);
}

test('dialog only mounts for an open complete scenario, installs copy handling, and never starts the script itself', () => {
  assert.equal(html({ open: false }), ''); assert.equal(html({ plugin: null }), ''); assert.equal(html({ scenario: null }), '');
  let running = 0, shown = 0, closed = 0, focused = 0;
  effects.length = 0; clipboardInstalls.length = 0;
  const tree = dialogTree({}, { ...emptyActions, run: () => running++ });
  tree.ref.current = { showModal: () => shown++, close: () => closed++,
    querySelector: selector => { assert.equal(selector, '[data-default-focus]'); return { focus: () => focused++ }; } };
  const cleanup = effects.map(effect => effect());
  assert.equal(shown, 1); assert.equal(focused, 1); assert.equal(running, 0);
  assert.equal(clipboardInstalls.length, 1); cleanup.forEach(remove => remove());
  assert.equal(closed, 1); assert.equal(clipboardInstalls.at(-1), 'removed');
});

test('header preserves localized plugin text and file name; running disables rerun/sample but keeps both close buttons available', () => {
  const rendered = html({ busy: true });
  assert.ok(rendered.includes('<strong>app.copy</strong>')); assert.ok(rendered.includes('<span>sample.txt</span>'));
  const buttons = tags(rendered, 'button');
  assert.ok(disabled(buttons.find(tag => tag.includes('script-demo-run-again'))));
  assert.equal(disabled(buttons.find(tag => tag.includes('script-demo-heading-close'))), false);
  assert.equal(disabled(buttons.find(tag => tag.includes('data-default-focus'))), false);
  let run = 0, sample = 0, close = 0;
  const tree = dialogTree({ busy: true }, { ...emptyActions, run: () => run++, openSample: () => sample++, close: () => close++ });
  ofType(tree, 'button').forEach(button => button.props.onClick());
  assert.deepEqual([run, sample, close], [0, 0, 2]);
  const opening = dialogTree({ openingSample: true }, { ...emptyActions, run: () => run++, openSample: () => sample++ });
  ofType(opening, 'button').forEach(button => button.props.onClick());
  assert.deepEqual([run, sample], [0, 0]);
});

test('text panes retain raw mixed newlines, remain readonly, and select/copy only their own pane on user action', () => {
  const events = [];
  const original = textPane.ScriptDemoTextPane({ title: 'original', subtitle: 'sample', text: state.scenario.inputText,
    onCopy: () => events.push('copy-original') });
  const output = textPane.ScriptDemoTextPane({ title: 'output', subtitle: 'result', text: state.result.outputText,
    onCopy: () => events.push('copy-output') });
  const left = ofType(original, 'textarea')[0], right = ofType(output, 'textarea')[0];
  assert.equal(left.props.value, 'a\r\nb\rc\n'); assert.equal(right.props.value, '<result>\r\n');
  assert.equal(left.props.readOnly, true); assert.equal(right.props.readOnly, true);
  assert.equal(left.props.onChange, undefined); assert.equal(left.props.onCopy, undefined);
  left.ref.current = { focus: () => events.push('focus-original'), select: () => events.push('select-original') };
  right.ref.current = { focus: () => events.push('focus-output'), select: () => events.push('select-output') };
  assert.deepEqual(events, []);
  ofType(output, 'button')[0].props.onClick(); ofType(original, 'button')[1].props.onClick();
  assert.deepEqual(events, ['focus-output', 'select-output', 'copy-original']);
  ofType(output, 'button')[1].props.onClick(); assert.equal(events.at(-1), 'copy-output');
});

test('detail status prioritizes operation or execution errors, then summary title, then changed/unchanged', () => {
  const report = { ...exec, summary: { title: 'app.copy', detail: 'raw detail' } };
  const componentHtml = patch => render(details.ScriptDemoDetailHeader, { state: { ...state, ...patch }, actions: emptyActions });
  const title = componentHtml({ result: { ...state.result, executionResult: report } });
  assert.ok(title.includes('title="app.copy"'));
  const failed = componentHtml({ result: { ...state.result, executionResult: report, error: { code: 'scriptResultTimeout' } } });
  assert.ok(failed.includes('title="failed:scriptResultTimeout"'));
  const currentError = componentHtml({ error: { localizationKey: 'app.error.clipboardWrite' },
    result: { ...state.result, executionResult: report, error: { code: 'scriptResultTimeout' } } });
  assert.ok(currentError.includes('title="translated:app.error.clipboardWrite"'));
  assert.ok(componentHtml({}).includes('title="translated:app.script_demo_completed_with_changes"'));
  const unchanged = componentHtml({ result: { ...state.result, diffSummary: { ...summary, hasChanges: false } } });
  assert.ok(unchanged.includes('title="translated:app.script_demo_completed_no_changes"'));
  const protocolFailure = componentHtml({ result: { ...state.result, executionResult: { ...report, status: 'failure' } } });
  assert.ok(protocolFailure.includes('title="app.copy"')); assert.ok(!protocolFailure.includes('script-demo-status is-error'));
});

test('change counts only appear when text changed; the report hint requires report content and the diff tab', () => {
  const report = { ...exec, logs: ['log only'] };
  const rendered = render(details.ScriptDemoDetailHeader, { state: { ...state,
    result: { ...state.result, executionResult: report } }, actions: emptyActions });
  assert.ok(rendered.includes('translated:app.placeholder:translated:app.added|1'));
  assert.ok(rendered.includes('translated:app.placeholder:translated:app.removed|1'));
  assert.ok(rendered.includes('script-demo-report-hint'));
  for (const patch of [{ detailTab: 'report' }, { result: { ...state.result, executionResult: exec } },
    { result: { ...state.result, executionResult: report, diffSummary: { ...summary, hasChanges: false } } }]) {
    assert.ok(!render(details.ScriptDemoDetailHeader, { state: { ...state, ...patch }, actions: emptyActions }).includes('script-demo-report-hint'));
  }
  const unchanged = render(details.ScriptDemoDetailHeader, { state: { ...state,
    result: { ...state.result, diffSummary: { ...summary, hasChanges: false } } }, actions: emptyActions });
  assert.ok(!unchanged.includes('script-demo-summary-chip'));
  const selected = [];
  const tree = details.ScriptDemoDetailHeader({ state: { ...state, result: { ...state.result, executionResult: report } },
    actions: { selectDetail: tab => selected.push(tab) } });
  ofType(tree, 'button').find(button => button.props.className === 'script-demo-report-hint').props.onClick();
  assert.deepEqual(selected, ['report']);
});

test('demo uses unified rows with both line numbers, markers, four-space tabs and full-width translated omission', () => {
  const rendered = render(details.ScriptDemoDetails, { state: { ...state, result: { ...state.result,
    diffRows: [...state.result.diffRows, { id: 2, kind: 'omitted', omittedTextKey: 'app.collapsed_placeholder_unchanged_lines', omittedLineCount: 42 }] } } });
  assert.equal((rendered.match(/class="script-demo-diff-row /g) ?? []).length, 2);
  assert.ok(rendered.includes('script-demo-diff-marker" aria-hidden="true">-'));
  assert.ok(rendered.includes('script-demo-diff-marker" aria-hidden="true">+'));
  assert.equal((rendered.match(/class="script-demo-diff-number"/g) ?? []).length, 4);
  assert.ok(rendered.includes('    &lt;old&gt;')); assert.ok(rendered.includes('    &lt;new&gt;'));
  assert.ok(rendered.includes('translated:app.collapsed_placeholder_unchanged_lines:42'));
  assert.ok(!rendered.includes('side-by-side')); assert.ok(!rendered.includes('<button'));
});

test('report keeps summary, diagnoses, excerpts, logs and copyText without locate/copy actions; thrown error takes report priority', () => {
  const report = { ...exec, summary: { title: 'app.copy', detail: 'Summary\ntext' },
    diagnostics: [{ id: 'd', line: 8, severity: 'error', message: '<diagnostic>', excerpt: 'user excerpt' }],
    logs: ['first log', 'second log'], copyText: 'additional raw text' };
  const rendered = render(details.ScriptDemoDetails, { state: { ...state, detailTab: 'report', result: { ...state.result, executionResult: report } } });
  assert.ok(rendered.includes('<h3>app.copy</h3>')); assert.ok(rendered.includes('Summary\ntext'));
  assert.ok(rendered.includes('translated:app.line_placeholder:8')); assert.ok(rendered.includes('&lt;diagnostic&gt;'));
  assert.ok(rendered.includes('translated:app.error')); assert.ok(rendered.includes('user excerpt'));
  assert.ok(rendered.includes('first log\nsecond log')); assert.ok(rendered.includes('translated:app.additional_text'));
  assert.ok(rendered.includes('additional raw text')); assert.ok(!rendered.includes('<button'));
  const failed = render(details.ScriptDemoDetails, { state: { ...state, detailTab: 'report',
    result: { ...state.result, executionResult: report, error: { code: 'scriptResultTimeout' } } } });
  assert.ok(failed.includes('translated:app.script_demo_failed')); assert.ok(failed.includes('failed:scriptResultTimeout'));
  assert.ok(!failed.includes('Summary\ntext'));
});

test('empty detail states remain honest and the result subtitle reflects only the actual result/error/mode', () => {
  assert.ok(html({ result: null }).includes('translated:app.script_demo_waiting'));
  assert.ok(html({ result: null, busy: true }).includes('translated:app.script_demo_running'));
  assert.ok(html({ result: null }).includes('translated:app.script_demo_not_run'));
  assert.ok(html({ result: { ...state.result, error: { code: 'scriptResultTimeout' } } }).includes('translated:app.script_demo_failed'));
  assert.ok(html({ result: { ...state.result, executionResult: { ...exec, status: 'failure' } } }).includes('translated:app.analyze_plus_transform'));
  const unchanged = render(details.ScriptDemoDetails, { state: { ...state, result: { ...state.result, diffSummary: { ...summary, hasChanges: false } } } });
  assert.ok(unchanged.includes('translated:app.script_demo_no_diff'));
  const noReport = render(details.ScriptDemoDetails, { state: { ...state, detailTab: 'report' } });
  assert.ok(noReport.includes('translated:app.script_demo_no_report'));
});

test('Escape and default Enter close even during execution; composition and button Enter keep their own behavior', () => {
  let close = 0, prevented = 0;
  const tree = dialogTree({ busy: true }, { ...emptyActions, close: () => close++ });
  const event = patch => ({ key: 'Enter', target: { closest: () => null }, preventDefault: () => prevented++, ...patch });
  tree.props.onCancel(event({ key: 'Escape' })); tree.props.onKeyDown(event());
  assert.equal(close, 2);
  for (const patch of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true },
    { nativeEvent: { isComposing: true } }, { keyCode: 229 }, { target: { closest: () => ({}) } }]) tree.props.onKeyDown(event(patch));
  assert.equal(close, 2);
  tree.props.onKeyDown(event({ key: 'Escape', isComposing: true })); assert.equal(close, 2);
  assert.equal(prevented, 3);
});
