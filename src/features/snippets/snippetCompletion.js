import { completionSnippetContent } from './snippetVariables.js';

const installed = new WeakMap();

export function snippetCompletionItems(monaco, snippets, model, position, now = new Date()) {
  const word = model.getWordUntilPosition(position);
  const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber,
    startColumn: word.startColumn, endColumn: word.endColumn };
  return snippets.filter(snippet => snippet.prefix.length > 0).map(snippet => {
    const text = completionSnippetContent(snippet.content, now);
    const parse = text.includes('$0') || text.includes('${');
    return { label: snippet.prefix, kind: monaco.languages.CompletionItemKind.Snippet,
      detail: snippet.name, documentation: snippet.content, insertText: text,
      insertTextRules: parse ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
        : monaco.languages.CompletionItemInsertTextRule.None, range };
  });
}

// One global provider per Monaco runtime, even while multiple owners overlap.
// Every invocation reads the latest live owner's list; updates need no reinstall.
export function installSnippetCompletion(monaco, getSnippets) {
  let state = installed.get(monaco);
  if (!state) {
    state = { readers: new Map(), provider: null };
    state.provider = monaco.languages.registerCompletionItemProvider('*', {
      provideCompletionItems(model, position) {
        const reader = [...state.readers.values()].at(-1);
        return { suggestions: snippetCompletionItems(monaco, reader?.() ?? [], model, position) };
      },
    });
    installed.set(monaco, state);
  }
  const owner = {};
  state.readers.set(owner, getSnippets);
  return { dispose() {
    if (!state.readers.delete(owner)) return;
    if (!state.readers.size) {
      state.provider.dispose();
      installed.delete(monaco);
    }
  } };
}
