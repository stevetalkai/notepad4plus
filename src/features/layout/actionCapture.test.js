import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptActionFixture } from '../scripts/scriptAppActionsTestSupport.js';

test('save keeps its invocation document even if editor focus changes during earlier asynchronous command checks', async () => {
  const f = scriptActionFixture('editor'), writes = [];
  const first = f.props.split.resolveTarget();
  const other = { documentId: 'other', model: { getValue: () => 'other text' }, role: 'quaternary' };
  let focused = first;
  f.props.split.resolveTarget = () => focused;
  f.props.session.save = async id => writes.push(id);
  const pending = f.action('save'); focused = other;
  await pending;
  assert.deepEqual(writes, ['body']); assert.deepEqual(f.calls.errors, []);
});

test('document extension commands receive the original editor target before focus changes during asynchronous dispatch', async () => {
  const calls = [];
  const f = scriptActionFixture('editor', { extensions: [{ handleCommand: (id, context) => {
    if (id !== 'review-document') return false;
    calls.push(context?.target); return true;
  } }] });
  const target = f.props.split.resolveTarget();
  let focused = target;
  f.props.split.resolveTarget = () => focused;
  const pending = f.action('review-document');
  focused = { documentId: 'other', model: {}, role: 'quaternary' };
  await pending;
  assert.equal(calls.length, 1); assert.equal(calls[0], target); assert.deepEqual(f.calls.errors, []);
});
