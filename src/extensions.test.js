import test from 'node:test';
import assert from 'node:assert/strict';
import { contributions, registerExtension, registeredExtensions } from './extensions.js';

test('extensions register once in order and cannot be changed afterwards', () => {
  assert.deepEqual(registeredExtensions(), []);
  assert.deepEqual(contributions('items'), []);
  registerExtension({ id: 'first', items: ['a', 'b'] }); registerExtension({ id: 'second', items: ['c'] });
  assert.deepEqual(contributions('items'), ['a', 'b', 'c']);
  assert.deepEqual(registeredExtensions().map(item => item.id), ['first', 'second']);
  assert.throws(() => registerExtension({ id: 'first' }));
  assert.throws(() => registerExtension({}));
  assert.throws(() => { registeredExtensions()[0].id = 'changed'; });
});
