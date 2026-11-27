import test from 'node:test';
import assert from 'node:assert/strict';
import { registerDocumentSymbols } from './documentSymbols.js';

const kinds = { String: 14, Function: 11, Class: 4 };

function registry() {
  const registrations = [];
  const disposable = { disposed: false, dispose() { this.disposed = true; } };
  const monaco = {
    Range: class {
      constructor(startLineNumber, startColumn, endLineNumber, endColumn) {
        Object.assign(this, { startLineNumber, startColumn, endLineNumber, endColumn });
      }
    },
    languages: { SymbolKind: kinds, registerDocumentSymbolProvider(selector, provider) {
      registrations.push({ selector, provider });
      return disposable;
    } },
  };
  const result = registerDocumentSymbols(monaco);
  return { registrations, disposable, result, provider: registrations[0].provider };
}

function model(language, text) {
  const lines = text.split('\n');
  return { getLanguageId: () => language, getLineCount: () => lines.length,
    getLineContent: (line) => lines[line - 1], isDisposed: () => false };
}

function collect(language, text) {
  return registry().provider.provideDocumentSymbols(model(language, text));
}

function assertSymbol(symbol, { name, detail, kind, line, column, end }) {
  assert.equal(symbol.name, name);
  assert.equal(symbol.detail, detail);
  assert.equal(symbol.kind, kind);
  assert.deepEqual({ ...symbol.range }, {
    startLineNumber: line, startColumn: column, endLineNumber: line, endColumn: end,
  });
  assert.equal(symbol.selectionRange, symbol.range);
  assert.equal(Object.hasOwn(symbol, 'children'), false);
}

test('wildcard registration keeps the Monaco disposable and does not replace language-specific registrations', () => {
  const { registrations, disposable, result } = registry();
  assert.equal(registrations.length, 1);
  assert.equal(registrations[0].selector, '*');
  assert.equal(result, disposable);
  result.dispose();
  assert.equal(disposable.disposed, true);
});

test('Markdown and MDX retain main heading labels, source order, single-line ranges and flat results', () => {
  const lines = ['# Root', '  ## Child ###', '### Third', '#### Fourth', '##### Fifth',
    '   ###### Sixth', '    # Too indented', '#No separator', '####### Too deep',
    'Setext title', '---', 'function ignored() {}'];
  for (const language of ['markdown', 'mdx']) {
    const symbols = collect(language, lines.join('\n'));
    assert.equal(symbols.length, 6);
    ['Root', 'Child', 'Third', 'Fourth', 'Fifth', 'Sixth'].forEach((name, index) => {
      assertSymbol(symbols[index], { name, detail: `H${index + 1}`, kind: kinds.String,
        line: index + 1, column: lines[index].indexOf('#') + 1, end: lines[index].length + 1 });
    });
  }
});

test('Markdown continues using main line rules inside fenced blocks', () => {
  const symbols = collect('markdown', '```text\n# Literal heading\n```');
  assertSymbol(symbols[0], { name: 'Literal heading', detail: 'H1', kind: kinds.String,
    line: 2, column: 1, end: '# Literal heading'.length + 1 });
});

test('Go collects functions, receiver methods and types from declaration keywords', () => {
  const lines = ['package fixture', 'func Alpha() {}', '  func (c *Counter) Increment() {}',
    'type Counter struct {}', '\ttype Reader interface {}', 'type Callback func(int)',
    'type Label string', 'var ignored = 1', 'function ignored() {}'];
  const symbols = collect('go', lines.join('\n'));
  assert.equal(symbols.length, 6);
  ['Alpha', 'Increment', 'Counter', 'Reader', 'Callback', 'Label'].forEach((name, index) => {
    const line = index + 2;
    const functional = index < 2;
    assertSymbol(symbols[index], { name, detail: functional ? 'func' : 'type',
      kind: functional ? kinds.Function : kinds.Class, line,
      column: lines[line - 1].indexOf(functional ? 'func' : 'type') + 1,
      end: lines[line - 1].length + 1 });
  });
});

test('other languages retain all main generic declaration forms and name-based selection starts', () => {
  const lines = [' export async function $fetch() {}', 'export class Counter {}', 'interface Reader {}',
    'enum State {}', 'struct Record {}', 'trait Store {}', ' public static func update() {}',
    'def snake_case():', 'fn rust_fn() {}', '// function hidden() {}', 'const ignored = () => 1'];
  const expected = ['$fetch', 'Counter', 'Reader', 'State', 'Record', 'Store', 'update', 'snake_case', 'rust_fn'];
  for (const language of ['javascript', 'typescript', 'python', 'swift', 'rust', 'proto', 'custom-fixture']) {
    const symbols = collect(language, lines.join('\n'));
    assert.equal(symbols.length, expected.length, language);
    expected.forEach((name, index) => {
      const type = index >= 1 && index <= 5;
      assertSymbol(symbols[index], { name, detail: type ? 'type' : 'function',
        kind: type ? kinds.Class : kinds.Function, line: index + 1,
        column: lines[index].indexOf(name) + 1, end: lines[index].length + 1 });
    });
  }
});

test('plain text, unrecognized lines and disposed or missing models produce no symbols', () => {
  const provider = registry().provider;
  assert.deepEqual(collect('plaintext', '# Title\nfunc Alpha() {}\nclass Counter {}\nfunction beta() {}'), []);
  assert.deepEqual(collect('json', '{\n  "function": "text"\n}'), []);
  assert.deepEqual(provider.provideDocumentSymbols(null), []);
  assert.deepEqual(provider.provideDocumentSymbols({ isDisposed: () => true }), []);
  const legacy = model('python', 'def alpha():');
  delete legacy.isDisposed;
  assert.equal(provider.provideDocumentSymbols(legacy)[0].name, 'alpha');
});

test('each collector limits source-ordered results to the first 500 declarations', () => {
  for (const [language, declaration] of [
    ['markdown', (index) => `## Heading${index}`], ['go', (index) => `func Function${index}() {}`],
    ['python', (index) => `def function${index}():`],
  ]) {
    const text = Array.from({ length: 502 }, (_, index) => `unrecognized line\n${declaration(index)}`).join('\n');
    const symbols = collect(language, text);
    assert.equal(symbols.length, 500, language);
    assert.equal(symbols[0].range.startLineNumber, 2, language);
    assert.equal(symbols.at(-1).range.startLineNumber, 1000, language);
    assert.match(symbols[0].name, /0$/);
    assert.match(symbols.at(-1).name, /499$/);
  }
});
