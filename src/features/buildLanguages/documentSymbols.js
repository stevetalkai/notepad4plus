import { collectBuildDeclarations } from "./scannerSupport.js";
import { initialMakefileState, scanMakefileLine } from "./makefileScanner.js";
import { initialCMakeState, scanCMakeLine } from "./cmakeScanner.js";

export function buildLanguageDocumentSymbols(monaco, model, cancellation, limit = 500) {
  const language = model.getLanguageId();
  if (language !== "makefile" && language !== "cmake") return null;
  let declarations = language === "makefile"
    ? collectBuildDeclarations(model, scanMakefileLine, initialMakefileState, limit, cancellation)
    : collectBuildDeclarations(model, scanCMakeLine, initialCMakeState, limit, cancellation);
  if (language === "makefile") {
    const phony = new Set(declarations.filter(item => item.phonyDeclaration).map(item => item.name));
    const defined = new Set(declarations.filter(item => !item.phonyDeclaration).map(item => item.name));
    declarations = declarations.filter(item => !item.phonyDeclaration || !defined.has(item.name))
      .map(item => ({ ...item, detail: phony.has(item.name) ? ".PHONY" : item.detail }));
  }
  return declarations.map(item => {
    const line = Math.max(1, item.line);
    const column = Math.max(1, item.column);
    const endColumn = Math.min(model.getLineContent(line).length + 1, column + Math.max(1, item.length || item.name.length));
    const range = new monaco.Range(line, column, line, Math.max(column + 1, endColumn));
    return { name: item.name, detail: item.detail, kind: monaco.languages.SymbolKind[item.kind],
      range, selectionRange: range };
  });
}
