import test from 'node:test';
import assert from 'node:assert/strict';
import { AIController } from './AIController.js';
import { aiErrorMessage, providerName } from './aiMessages.js';
import { AI_OPERATIONS, AI_TOOLBAR_OPERATIONS, graphemeCount, translatePrompt } from './aiOperations.js';
import { buildAIPaletteCommands } from './aiPaletteCommands.js';
import { tForLocale } from '../../i18n/zh-Hans.js';

const translate = (key, params) => tForLocale('en', key, params);

function model(initial) {
  let text = initial;
  const lines = () => text.split('\n');
  return {
    getValue: () => text, isDisposed: () => false,
    getOffsetAt: ({ lineNumber, column }) => lines().slice(0, lineNumber - 1).reduce((sum, line) => sum + line.length + 1, 0) + column - 1,
    replaceUndoable(value) { text = value; this.replaced = (this.replaced ?? 0) + 1; },
  };
}

function fixture({ text = 'alpha\nbeta', selection = null, hasKey = true, answers = [], reply = 'RESULT', fail = null } = {}) {
  const buffer = model(text);
  const entry = { buffer, metadata: { id: 'doc', name: 'notes.txt', readOnlyInEditor: false }, endings: new Map() };
  const session = { activeId: 'doc', entries: new Map([['doc', entry]]), autoSavePauseCount: 0 };
  const editor = { getSelections: () => selection ? [selection] : [], getPosition: () => ({ lineNumber: 1, column: 1 }) };
  const split = { resolveTarget: id => ({ documentId: id, model: buffer, editor }) };
  const dialogs = [], notices = [], requests = [], opened = [];
  const platform = {
    getAiSettings: async () => ({ hasKey, translateTarget: 'Japanese' }),
    saveAiSettings: async update => { requests.push(['settings', update]); return {}; },
    aiComplete: async request => { requests.push(['complete', request]); if (fail) throw fail; return { text: reply }; },
    cancelAiRequest: async id => { requests.push(['cancel', id]); },
  };
  const controller = new AIController({ session, split, platform, translate,
    show: async dialog => { dialogs.push(dialog); const answer = answers.shift(); return typeof answer === 'function' ? answer(dialog) : answer ?? 'cancel'; },
    notify: (key, params = {}, type = 'success') => notices.push({ key, params, type }),
    openSettings: tab => opened.push(tab) });
  return { controller, session, split, editor, entry, buffer, dialogs, notices, requests, opened };
}

test('operations keep the original prompts and the toolbar omits Explain Code', () => {
  assert.deepEqual(AI_OPERATIONS.map(({ id }) => id), ['translate', 'summarize', 'fix-grammar', 'improve-writing', 'explain-code', 'simplify']);
  assert.deepEqual(AI_TOOLBAR_OPERATIONS.map(({ id }) => id), ['translate', 'summarize', 'fix-grammar', 'improve-writing', 'simplify']);
  assert.equal(translatePrompt('German'), 'Translate the following text to German. Output only the translated text, no explanation.');
  assert.match(AI_OPERATIONS[1].prompt, /^Summarize the following text concisely\. Keep the same language/);
  assert.equal(graphemeCount('👨‍👩‍👧中a'), 3);
});

test('a confirmed quick operation sends the whole text and applies the previewed result to the bound document', async () => {
  const f = fixture({ answers: ['ok', 'apply'] });
  await f.controller.run('summarize');
  assert.equal(f.dialogs[0].type, 'confirm');
  assert.equal(f.dialogs[0].message, translate('app.ai.confirm_desc.summarize'));
  assert.equal(f.dialogs[0].approveLabel, 'Run');
  const [, request] = f.requests.find(([kind]) => kind === 'complete');
  assert.deepEqual({ ...request, requestId: 'id' }, { requestId: 'id', systemPrompt: AI_OPERATIONS[1].prompt,
    userText: 'alpha\nbeta', timeoutSeconds: 50 });
  assert.deepEqual(f.dialogs[1], { type: 'ai-result', title: 'Summarize', original: 'alpha\nbeta', result: 'RESULT' });
  assert.equal(f.buffer.getValue(), 'RESULT');
  assert.equal(f.controller.getSnapshot().busy, false);
});

test('a selection is the only input and the result is spliced back into it', async () => {
  const selection = { startLineNumber: 2, startColumn: 1, endLineNumber: 2, endColumn: 5 };
  const f = fixture({ selection, answers: ['ok', 'apply'] });
  await f.controller.run('fix-grammar');
  assert.equal(f.requests.find(([kind]) => kind === 'complete')[1].userText, 'beta');
  assert.equal(f.dialogs[1].title, 'Fix Grammar (Selection)');
  assert.equal(f.buffer.getValue(), 'alpha\nRESULT');
});

test('switching groups while checking the API key preserves the original document and selection', async () => {
  const selection = { startLineNumber: 2, startColumn: 1, endLineNumber: 2, endColumn: 5 };
  const f = fixture({ selection, answers: ['ok', 'apply'] });
  const other = model('other group');
  f.session.entries.set('other', { buffer: other, metadata: { id: 'other', name: 'other.txt' } });
  let focused = { documentId: 'doc', model: f.buffer, editor: f.editor, role: 'quaternary' }, finish;
  f.split.resolveTarget = () => focused;
  f.controller.platform.getAiSettings = () => new Promise(resolve => { finish = resolve; });
  const pending = f.controller.run('summarize');
  f.session.activeId = 'other'; focused = { documentId: 'other', model: other, role: 'primary' };
  finish({ hasKey: true }); await pending;
  assert.equal(f.requests.find(([kind]) => kind === 'complete')[1].userText, 'beta');
  assert.equal(f.buffer.getValue(), 'alpha\nRESULT'); assert.equal(other.getValue(), 'other group');
});

test('an action captured for a replaced model cannot send the replacement document to AI', async () => {
  const f = fixture();
  await f.controller.run('summarize', { documentId: 'doc', model: model('old model') });
  assert.equal(f.requests.length, 0); assert.equal(f.notices[0].key, 'app.ai_no_active_document');
});

test('changed or closed documents are never overwritten', async () => {
  const changed = fixture({ answers: ['ok', dialog => { changed.buffer.replaceUndoable('typed meanwhile'); return 'apply'; }] });
  await changed.controller.run('simplify');
  assert.equal(changed.buffer.getValue(), 'typed meanwhile');
  assert.deepEqual(changed.notices.at(-1), { key: 'app.ai_document_changed_review', params: {}, type: 'warning' });

  const closed = fixture({ answers: ['ok', () => { closed.session.entries.delete('doc'); return 'apply'; }] });
  await closed.controller.run('simplify');
  assert.equal(closed.notices.at(-1).key, 'app.ai_target_document_closed');

  const discarded = fixture({ answers: ['ok', 'discard'] });
  await discarded.controller.run('summarize');
  assert.equal(discarded.buffer.getValue(), 'alpha\nbeta');
  assert.equal(discarded.notices.at(-1).key, 'app.ai_result_discarded');
});

test('translation asks for the language, remembers it and needs no run confirmation', async () => {
  const f = fixture({ answers: [{ language: ' Swahili ' }, 'apply'] });
  await f.controller.run('translate');
  assert.deepEqual(f.dialogs[0], { type: 'ai-translate', initial: 'Japanese' });
  assert.deepEqual(f.requests[0], ['settings', { translateTarget: 'Swahili' }]);
  assert.equal(f.requests[1][1].systemPrompt, translatePrompt('Swahili'));
  assert.equal(f.dialogs[1].title, 'Translate → Swahili');
});

test('missing keys, empty documents, cancellation and errors give the original feedback', async () => {
  const noKey = fixture({ hasKey: false, answers: ['ok'] });
  await noKey.controller.run('summarize');
  assert.equal(noKey.dialogs[0].title, translate('app.ai_no_api_key'));
  assert.deepEqual(noKey.opened, ['ai']);
  assert.equal(noKey.requests.length, 0);

  const empty = fixture({ text: '' });
  await empty.controller.run('summarize');
  assert.equal(empty.notices[0].key, 'app.ai_document_empty');

  const declined = fixture({ answers: ['cancel'] });
  await declined.controller.run('summarize');
  assert.equal(declined.notices[0].key, 'app.ai_operation_cancelled');
  assert.equal(declined.requests.length, 0);

  const cancelled = fixture({ answers: ['ok'], fail: { code: 'aiFailed', kind: 'cancelled' } });
  await cancelled.controller.run('summarize');
  assert.equal(cancelled.notices[0].key, 'app.ai_operation_cancelled');

  const failed = fixture({ answers: ['ok'], fail: { code: 'aiFailed', kind: 'rateLimited', provider: 'deepSeek', model: 'deepseek-v4-flash' } });
  await failed.controller.run('summarize');
  assert.equal(failed.notices[0].key, 'app.ai_error');
  assert.match(failed.notices[0].params.detail, /DeepSeek/);
});

test('large inputs ask with the large-input warning even for translation', async () => {
  const f = fixture({ text: 'x'.repeat(30000), answers: [{ language: 'German' }, 'cancel'] });
  await f.controller.run('translate');
  assert.equal(f.dialogs[1].title, translate('app.ai_confirm_large_input_title'));
  assert.match(f.dialogs[1].message, /30,000/);
});

test('error kinds become the original messages and the palette lists the AI group', () => {
  assert.equal(providerName('zhipu', 'zh-Hans'), '智谱');
  assert.equal(providerName('anthropic'), 'Claude');
  assert.equal(aiErrorMessage({ code: 'aiFailed', kind: 'http', status: 418, body: 'teapot' }), tForLocale(undefined, 'app.ai_error_http', { status: 418, detail: 'teapot' }));
  const f = fixture();
  const rows = buildAIPaletteCommands(f.session, translate);
  assert.deepEqual(rows.map(row => row.id), ['ai-op-translate', 'ai-op-summarize', 'ai-op-fix-grammar', 'ai-op-improve-writing',
    'ai-op-explain-code', 'ai-op-simplify', 'ai-settings', 'ai-writing-assistant']);
  assert.equal(rows[1].label, translate('app.quickaction.ai_operation', { name: 'Summarize' }));
  const empty = buildAIPaletteCommands(fixture({ text: '' }).session, translate);
  assert.equal(empty[0].available, false);
  assert.equal(empty[6].available, true, 'settings never need a document');
});
