import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './documentTestSupport.js';

test('single and batch close flush annotations after prompted saving and before native handles are released', async () => {
  for (const batch of [false, true]) {
    const events = [];
    const { session, id } = setup({ saveDocument: async request => {
      events.push('save'); return { id: request.id, path: '/saved.txt', name: 'saved.txt', version: 'saved-version' };
    }, releaseDocument: async () => events.push('release') });
    session.getBuffer(id).setValue('unsaved draft');
    const flush = async () => { events.push('annotations'); assert.equal(session.entries.get(id).metadata.version, 'saved-version'); };
    const result = batch ? await session.closeTabs({ scope: 'all' }, async () => 'save', flush)
      : await session.close(id, async () => 'save', flush);
    assert.equal(result, true);
    assert.deepEqual(events, ['save', 'annotations', 'release']);
  }
});

test('edits while annotation flush waits cancel closing before native document release', async () => {
  for (const batch of [false, true]) {
    let finish, started;
    const waiting = new Promise(done => { started = done; });
    const { session, id, released } = setup();
    const flush = () => new Promise(done => { finish = done; started(); });
    const closing = batch ? session.closeTabs({ scope: 'all' }, async () => 'discard', flush)
      : session.close(id, async () => 'discard', flush);
    await waiting;
    session.getBuffer(id).setValue('typed while waiting'); finish();
    assert.equal(await closing, false);
    assert.deepEqual(released, []);
    assert.equal(session.getBuffer(id).getValue(), 'typed while waiting');
  }
});
