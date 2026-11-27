import test from 'node:test';
import assert from 'node:assert/strict';
import { expandedSnippetContent, completionSnippetContent, filterSnippets } from './snippetVariables.js';

const now = new Date(2032, 0, 9, 3, 4, 5);

test('manual and completion paths expand all local date components consistently', () => {
  const content = '${date}|${time}|${datetime}|${year}|${month}|${day}|${date}';
  const expected = '2032-01-09|03:04:05|2032-01-09 03:04:05|2032|01|09|2032-01-09';
  assert.equal(expandedSnippetContent(content, now), expected);
  assert.equal(completionSnippetContent(content, now), expected);
});

test('manual cursor markers disappear but completion markers become final tab stops', () => {
  const content = '  before${cursor}\r\n中🙂${cursor}\rafter\n${unknown}\n$1';
  assert.equal(expandedSnippetContent(content, now), '  before\r\n中🙂\rafter\n${unknown}\n$1');
  assert.equal(completionSnippetContent(content, now), '  before$0\r\n中🙂$0\rafter\n${unknown}\n$1');
  assert.equal(expandedSnippetContent('${cursor}', now), '');
  assert.equal(expandedSnippetContent('', now), '');
});

test('search uses names or prefixes without trimming, matching contents or changing order', () => {
  const entries = [
    { name: 'First', prefix: 'CL', content: 'secret body' },
    { name: 'CONSOLE log', prefix: '', content: '' },
    { name: '  raw  ', prefix: ' raw ', content: '' },
  ];
  assert.equal(filterSnippets(entries, '', 'en'), entries);
  assert.deepEqual(filterSnippets(entries, 'cl', 'en'), [entries[0]]);
  assert.deepEqual(filterSnippets(entries, 'console', 'en'), [entries[1]]);
  assert.deepEqual(filterSnippets(entries, 'secret', 'en'), []);
  assert.deepEqual(filterSnippets(entries, ' raw ', 'en'), [entries[2]]);
});
