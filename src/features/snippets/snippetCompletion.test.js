import test from 'node:test';
import assert from 'node:assert/strict';
import { installSnippetCompletion, snippetCompletionItems } from './snippetCompletion.js';

function monacoFixture() {
  const providers = [];
  let disposed = 0;
  return { providers, get disposed() { return disposed; }, languages: {
    CompletionItemKind: { Snippet: 27 }, CompletionItemInsertTextRule: { None: 0, InsertAsSnippet: 4 },
    registerCompletionItemProvider(language, provider) {
      providers.push({ language, provider });
      return { dispose: () => disposed++ };
    },
  } };
}
const model = { getWordUntilPosition: () => ({ startColumn: 5, endColumn: 8 }) };
const position = { lineNumber: 3, column: 8 };
const entry = (prefix, content, name = prefix) => ({ prefix, content, name });

test('completions preserve main range, labels, raw documentation and marker parsing rules', () => {
  const monaco = monacoFixture();
  const list = [entry('', 'excluded'), entry('one', 'console.log(${cursor});'),
    entry('date', '${date}'), entry('one', '${1:name}'), entry('plain', '$1'), entry(' ', '${UNKNOWN}')];
  const items = snippetCompletionItems(monaco, list, model, position, new Date(2032, 0, 9));
  assert.deepEqual(items.map(item => item.label), ['one', 'date', 'one', 'plain', ' ']);
  assert.equal(items[0].insertText, 'console.log($0);');
  assert.equal(items[0].documentation, 'console.log(${cursor});');
  assert.equal(items[1].insertText, '2032-01-09');
  assert.deepEqual(items.map(item => item.insertTextRules), [4, 0, 4, 0, 4]);
  assert.deepEqual(items[0].range, { startLineNumber: 3, endLineNumber: 3, startColumn: 5, endColumn: 8 });
});

test('a single global provider reads changes immediately without registering duplicates', () => {
  const monaco = monacoFixture();
  let current = [entry('before', 'A')];
  const disposable = installSnippetCompletion(monaco, () => current);
  const provider = monaco.providers[0].provider;
  assert.equal(monaco.providers[0].language, '*');
  assert.equal(provider.provideCompletionItems(model, position).suggestions[0].label, 'before');
  current = [entry('after', 'B')];
  assert.equal(provider.provideCompletionItems(model, position).suggestions[0].insertText, 'B');
  current = [];
  assert.deepEqual(provider.provideCompletionItems(model, position).suggestions, []);
  assert.equal(monaco.providers.length, 1);
  disposable.dispose(); disposable.dispose();
  assert.equal(monaco.disposed, 1);
  assert.deepEqual(provider.provideCompletionItems(model, position).suggestions, []);
});

test('overlapping owners share registration and releasing the newest owner restores a live reader', () => {
  const monaco = monacoFixture();
  const first = installSnippetCompletion(monaco, () => [entry('first', '1')]);
  const second = installSnippetCompletion(monaco, () => [entry('second', '2')]);
  assert.equal(monaco.providers.length, 1);
  const provider = monaco.providers[0].provider;
  assert.equal(provider.provideCompletionItems(model, position).suggestions[0].label, 'second');
  second.dispose();
  assert.equal(monaco.disposed, 0);
  assert.equal(provider.provideCompletionItems(model, position).suggestions[0].label, 'first');
  first.dispose();
  assert.equal(monaco.disposed, 1);
  const next = installSnippetCompletion(monaco, () => []);
  assert.equal(monaco.providers.length, 2);
  next.dispose();
  assert.equal(monaco.disposed, 2);
});
