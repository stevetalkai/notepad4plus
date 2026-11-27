import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, settle, deferred, context, status, result } from './xmlValidationTestSupport.js';

test('XML diagnostics mark only the captured primary body and changed text rejects old results and reveal actions', async () => {
  const pending = deferred(), issue = { line: 1, column: 3, message: 'bad body', file: '', isDocument: true };
  let delayed = false;
  const f = fixture({ startXMLValidation: request => delayed ? pending.promise : Promise.resolve(status(request, 'completed', result({ valid: false,
    issues: [issue, { ...issue, file: 'file:///rules/example.xsd', isDocument: false }] }))) });
  await settle(); assert.equal(f.timers.size, 1); await f.controller.validate();
  assert.equal(f.markers.at(-1)[2].length, 1); assert.equal(f.controller.reveal(issue), true);
  delayed = true; const validating = f.controller.validate(); await settle();
  const request = { sessionId: f.controller.getSnapshot().sessionId, requestId: '2' };
  f.model.edit('<next/>'); assert.deepEqual(f.markers.at(-1)[2], []);
  pending.resolve(status(request)); await validating;
  assert.equal(f.controller.getSnapshot().phase, 'stale'); assert.equal(f.controller.reveal(issue), false);
  f.controller.dispose();
});

test('XML switching or comparison cancels pending native starts, clears markers and keeps each model rule choice', async () => {
  const pending = deferred(), calls = [];
  const f = fixture({ getXMLContext: async ({ modelId }) => context(modelId, modelId === 'one.xml'
    ? { mode: 'xsd', ruleName: 'one.xsd' } : {}),
    startXMLValidation: request => { calls.push(['start', request]); return pending.promise; },
    readXMLValidation: async () => status(calls[0][1], 'completed', result({ valid: false, errorCode: 'cancelled' })),
    cancelXMLValidation: async request => { calls.push(['cancel', request]); } });
  await settle(); const validation = f.controller.validate(); await settle();
  const two = f.createModel('two.xml'); f.session.entries.set('two', { buffer: two, metadata: { name: 'two.xml' } });
  f.activate('two', two); await settle(); pending.resolve(status(calls[0][1], 'running')); await validation; await settle();
  assert.equal(calls.filter(call => call[0] === 'cancel').length, 1);
  assert.equal(f.controller.getSnapshot().ruleName, null); f.activate('one', f.model);
  assert.equal(f.controller.getSnapshot().ruleName, 'one.xsd'); f.setBlocked(true);
  assert.equal(f.controller.getSnapshot(), null); assert.deepEqual(f.markers.at(-1)[2], []);
  f.setBlocked(false); assert.equal(f.controller.getSnapshot().ruleName, 'one.xsd'); f.controller.dispose();
});

test('text edits reject an old XML rule pick reply; declared DTD needs no rule', async () => {
  const chosen = deferred(); let picks = 0;
  const f = fixture();
  const pick = async request => { picks++; assert.equal(request.mode, 'declaredDTD'); return chosen.promise; };
  await settle(); assert.equal(f.controller.setMode('declaredDTD'), true);
  const selecting = f.controller.choose(pick); await settle(); assert.equal(picks, 1);
  f.model.edit('<changed/>'); chosen.resolve({ cancelled: false, warning: null,
    context: context('one.xml', { mode: 'xsd', ruleName: 'late.xsd' }) });
  assert.equal(await selecting, false); await settle();
  assert.equal(f.controller.getSnapshot().ruleName, null); assert.equal(f.model.getValue(), '<changed/>'); f.controller.dispose();
});

test('XML clear waits for its native reply and adopts an acknowledged clear with a persistence warning; late context is released on dispose', async () => {
  const cleared = deferred(), late = deferred(); let contexts = 0;
  const f = fixture({ getXMLContext: async ({ modelId }) => {
    contexts++; return contexts === 1 ? context(modelId, { mode: 'dtd', ruleName: 'old.dtd' }) : late.promise;
  }, clearXMLRule: () => cleared.promise });
  await settle(); const clearing = f.controller.clearRule(); await settle();
  assert.equal(f.controller.getSnapshot().ruleName, 'old.dtd');
  cleared.resolve(context('one.xml', { warning: { code: 'store_save_failed', detail: '' } }));
  await clearing; assert.equal(f.controller.getSnapshot().ruleName, null);
  assert.equal(f.controller.getSnapshot().warning.code, 'store_save_failed');
  const two = f.createModel('two.xml'); f.session.entries.set('two', { buffer: two, metadata: { name: 'two.xml' } });
  f.activate('two', two); f.controller.dispose(); late.resolve(context('two.xml')); await settle();
  assert.ok(f.calls.some(call => call[0] === 'release' && call[1].sessionId === 'session-two.xml'));
});
