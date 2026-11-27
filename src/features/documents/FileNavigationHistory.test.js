import test from 'node:test';
import assert from 'node:assert/strict';
import { FileNavigationHistory } from './FileNavigationHistory.js';

const visit = (history, ids) => ids.forEach((id) => history.recordVisit(id));

test('back/forward preserve the visit order, and selecting the current file retains its forward branch', () => {
  const history = new FileNavigationHistory();
  assert.equal(history.goBack(), null);
  assert.equal(history.goForward(), null);
  visit(history, ['A', 'B', 'C']);
  assert.equal(history.goBack(), 'B');
  history.recordVisit('B');
  assert.equal(history.goForward(), 'C');
  assert.deepEqual(history.entries, ['A', 'B', 'C']);
  assert.equal(history.goForward(), null);
  assert.equal(history.goBack(), 'B');
  history.recordVisit('D');
  assert.deepEqual(history.entries, ['A', 'B', 'D']);
  assert.equal(history.goForward(), null);
});

test('nonadjacent revisits retain the route rather than deduplicating each document globally', () => {
  const history = new FileNavigationHistory(); visit(history, ['A', 'B', 'A', 'C']);
  assert.equal(history.goBack(), 'A');
  assert.equal(history.goBack(), 'B');
  assert.equal(history.goBack(), 'A');
  assert.equal(history.goBack(), null);
  assert.equal(history.goForward(), 'B');
  assert.deepEqual(history.entries, ['A', 'B', 'A', 'C']);
});

test('closing a document merges the now-adjacent visits and maps the cursor to the preceding survivor', () => {
  const history = new FileNavigationHistory(); visit(history, ['A', 'B', 'A', 'C', 'D']);
  history.goBack(); history.goBack(); history.goBack();
  assert.equal(history.currentId, 'B');
  history.retain(new Set(['A', 'C', 'D']));
  assert.deepEqual(history.entries, ['A', 'C', 'D']);
  assert.equal(history.currentId, 'A');
  assert.equal(history.goBack(), null);
  assert.equal(history.goForward(), 'C');
  history.retain(new Set(['A', 'D']));
  assert.equal(history.currentId, 'A');
  assert.equal(history.goForward(), 'D');
});

test('when every earlier visit closes, retention picks the first remaining visit or clears an empty route', () => {
  const history = new FileNavigationHistory(); visit(history, ['A', 'B', 'C']);
  history.goBack(); history.goBack();
  history.retain(new Set(['C']));
  assert.equal(history.currentId, 'C');
  assert.equal(history.canGoBack, false);
  assert.equal(history.canGoForward, false);
  history.retain(new Set());
  assert.equal(history.currentId, null);
  assert.equal(history.goBack(), null);
  assert.equal(history.goForward(), null);
});

test('the capacity is fifty visits, including repeated files, and removes only the oldest excess', () => {
  const history = new FileNavigationHistory();
  for (let index = 0; index < 75; index++) history.recordVisit(index % 2 ? 'B' : 'A');
  assert.equal(history.entries.length, 50);
  assert.equal(history.entries[0], 'B');
  assert.equal(history.currentId, 'A');
  let backSteps = 0;
  while (history.goBack() !== null) backSteps++;
  assert.equal(backSteps, 49);
  assert.equal(history.currentId, 'B');
  history.recordVisit('C');
  assert.deepEqual(history.entries, ['B', 'C']);
});

test('a minimum-capacity history still holds its current document and clear resets both directions', () => {
  const history = new FileNavigationHistory(0); visit(history, ['A', 'B', 'C']);
  assert.deepEqual(history.entries, ['C']);
  assert.equal(history.goBack(), null);
  history.clear();
  assert.equal(history.currentId, null);
  assert.equal(history.canGoBack, false);
  assert.equal(history.canGoForward, false);
});
