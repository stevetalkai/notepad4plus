import { buildLanguageDocumentSymbols } from '../buildLanguages/documentSymbols.js';

const MAX_SYMBOLS = 500;

function lineRange(monaco, lineNumber, lineText, startColumn = 1) {
  return new monaco.Range(
    lineNumber,
    startColumn,
    lineNumber,
    Math.max(startColumn + 1, lineText.length + 1)
  );
}

function pushSymbol(monaco, symbols, lineNumber, lineText, name, detail, kind, startColumn = 1) {
  if (!name || symbols.length >= MAX_SYMBOLS) {
    return;
  }

  const range = lineRange(monaco, lineNumber, lineText, startColumn);
  symbols.push({
    name,
    detail,
    kind,
    range,
    selectionRange: range
  });
}

function matchGenericCodeSymbol(line) {
  const patterns = [
    {
      regex: /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/,
      detail: "function"
    },
    {
      regex: /^\s*(?:export\s+)?(?:class|interface|enum|struct|trait)\s+([A-Za-z_$][\w$]*)/,
      detail: "type"
    },
    {
      regex: /^\s*(?:public|private|protected|internal|static|final|open|override|async|mutating|\s)*func\s+([A-Za-z_$][\w$]*)\s*\(/,
      detail: "function"
    },
    {
      regex: /^\s*(?:def|fn)\s+([A-Za-z_][\w]*)\s*\(/,
      detail: "function"
    }
  ];

  for (const pattern of patterns) {
    const match = line.match(pattern.regex);
    if (match) {
      return { name: match[1], detail: pattern.detail };
    }
  }

  return null;
}

function collectMarkdownSymbols(monaco, model, symbols) {
  const kind = monaco.languages.SymbolKind.String;
  const count = model.getLineCount();
  for (let lineNumber = 1; lineNumber <= count && symbols.length < MAX_SYMBOLS; lineNumber += 1) {
    const line = model.getLineContent(lineNumber);
    const match = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (!match) {
      continue;
    }
    pushSymbol(monaco, symbols, lineNumber, line, match[2], `H${match[1].length}`, kind, line.indexOf("#") + 1);
  }
}

function collectGoSymbols(monaco, model, symbols) {
  const count = model.getLineCount();
  for (let lineNumber = 1; lineNumber <= count && symbols.length < MAX_SYMBOLS; lineNumber += 1) {
    const line = model.getLineContent(lineNumber);
    const funcMatch = line.match(/^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/);
    if (funcMatch) {
      pushSymbol(monaco, symbols, lineNumber, line, funcMatch[1], "func", monaco.languages.SymbolKind.Function, line.indexOf("func") + 1);
      continue;
    }

    const typeMatch = line.match(/^\s*type\s+([A-Za-z_]\w*)\s+(?:struct|interface|func|\w+)/);
    if (typeMatch) {
      pushSymbol(monaco, symbols, lineNumber, line, typeMatch[1], "type", monaco.languages.SymbolKind.Class, line.indexOf("type") + 1);
    }
  }
}

function collectGenericCodeSymbols(monaco, model, symbols) {
  const count = model.getLineCount();
  for (let lineNumber = 1; lineNumber <= count && symbols.length < MAX_SYMBOLS; lineNumber += 1) {
    const line = model.getLineContent(lineNumber);
    const match = matchGenericCodeSymbol(line);
    if (!match) {
      continue;
    }

    const kind = match.detail === "type"
      ? monaco.languages.SymbolKind.Class
      : monaco.languages.SymbolKind.Function;
    pushSymbol(monaco, symbols, lineNumber, line, match.name, match.detail, kind, Math.max(1, line.indexOf(match.name) + 1));
  }
}

export function registerDocumentSymbols(monaco) {
  return monaco.languages.registerDocumentSymbolProvider("*", {
    provideDocumentSymbols(model, cancellation) {
      if (!model || typeof model.isDisposed === "function" && model.isDisposed()) {
        return [];
      }

      const languageId = model.getLanguageId();
      const buildSymbols = buildLanguageDocumentSymbols(monaco, model, cancellation, MAX_SYMBOLS);
      if (buildSymbols) return buildSymbols;
      const symbols = [];

      if (languageId === "markdown" || languageId === "mdx") {
        collectMarkdownSymbols(monaco, model, symbols);
      } else if (languageId === "go") {
        collectGoSymbols(monaco, model, symbols);
      } else if (languageId !== "plaintext") {
        collectGenericCodeSymbols(monaco, model, symbols);
      }

      return symbols;
    }
  });
}
