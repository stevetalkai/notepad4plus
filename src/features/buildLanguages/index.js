import { BuildLanguageState } from "./scannerSupport.js";
import { SPECIAL_TARGETS, initialMakefileState, scanMakefileLine } from "./makefileScanner.js";
import { initialCMakeState, scanCMakeLine } from "./cmakeScanner.js";
import { cmakeFoldingRanges } from "./cmakeFolding.js";

// Rule headers (`target: deps`, `.c.o:`) but not assignments or special targets such as .PHONY.
const RULE_HEADER = new RegExp(
  `^(?!(?:${[...SPECIAL_TARGETS].map(name => name.replace(".", "\\.")).join("|")})\\b)[^\\s#][^#=]*:(?!=)[^#=]*(?:#.*)?$`, "u");
const RECIPE_PREFIX_ASSIGNMENT = "^\\s*\\.RECIPEPREFIX\\b";

const COMMON_CONFIGURATION = {
  comments: { lineComment: "#" },
  brackets: [["(", ")"], ["{", "}"], ["[", "]"]],
  autoClosingPairs: [{ open: "(", close: ")", notIn: ["string", "comment"] },
    { open: "{", close: "}", notIn: ["string", "comment"] },
    { open: '"', close: '"', notIn: ["string", "comment"] }],
};

const CMAKE_INDENTATION = {
  increaseIndentPattern: /^\s*(?:if|elseif|else|foreach|while|function|macro|block)\s*\(.*\)\s*(?:#.*)?$/iu,
  decreaseIndentPattern: /^\s*(?:endif|endforeach|endwhile|endfunction|endmacro|endblock|else|elseif)\s*\(/iu,
};

const LANGUAGES = [
  ["makefile", ["Makefile", "makefile"], [".mk"], ["Makefile", "makefile", "GNUmakefile"], initialMakefileState, scanMakefileLine],
  ["cmake", ["CMake", "cmake"], [".cmake"], ["CMakeLists.txt"], initialCMakeState, scanCMakeLine],
];

export function registerBuildLanguages(monaco) {
  const disposables = [];
  const originalInsertSpaces = new Map();
  const contentListeners = new Map();
  const customPrefixModels = new Set();
  let makefileConfiguration = null;

  // Makefile rule headers are followed by a tab, which is wrong once any open file redefines .RECIPEPREFIX.
  // Language configuration is per language, so auto-indent is switched off while such a file is open.
  const configureMakefile = () => {
    makefileConfiguration?.dispose();
    const rules = customPrefixModels.size
      ? {}
      : { onEnterRules: [{ beforeText: RULE_HEADER, action: { indentAction: monaco.languages.IndentAction.Indent } }] };
    makefileConfiguration = monaco.languages.setLanguageConfiguration("makefile", {
      ...COMMON_CONFIGURATION,
      folding: { markers: { start: /^\s*(?:define|ifeq|ifneq|ifdef|ifndef)\b/u, end: /^\s*(?:endef|endif)\b/u } },
      ...rules,
    });
  };
  const refreshCustomPrefix = model => {
    const custom = model.findMatches(RECIPE_PREFIX_ASSIGNMENT, false, true, true, null, false, 1).length > 0;
    if (custom === customPrefixModels.has(model)) return;
    if (custom) customPrefixModels.add(model); else customPrefixModels.delete(model);
    configureMakefile();
  };

  const untrack = model => {
    if (originalInsertSpaces.has(model)) {
      if (!model.isDisposed()) model.updateOptions({ insertSpaces: originalInsertSpaces.get(model) });
      originalInsertSpaces.delete(model);
    }
    contentListeners.get(model)?.dispose();
    contentListeners.delete(model);
    if (customPrefixModels.delete(model)) configureMakefile();
  };
  const track = model => {
    if (model.isDisposed()) return;
    if (model.getLanguageId() !== "makefile") { untrack(model); return; }
    if (!originalInsertSpaces.has(model)) originalInsertSpaces.set(model, model.getOptions().insertSpaces);
    model.updateOptions({ insertSpaces: false });
    if (!contentListeners.has(model)) {
      contentListeners.set(model, model.onDidChangeContent(event => {
        // Typing happens one character at a time, so also look at the edited line itself.
        const touchesPrefix = change => change.text.includes("RECIPEPREFIX")
          || (change.range.startLineNumber <= model.getLineCount()
            && model.getLineContent(change.range.startLineNumber).includes("RECIPEPREFIX"));
        if (customPrefixModels.has(model) || event.changes.some(touchesPrefix)) {
          refreshCustomPrefix(model);
        }
      }));
    }
    refreshCustomPrefix(model);
  };

  for (const [id, aliases, extensions, filenames, initial, scan] of LANGUAGES) {
    disposables.push(monaco.languages.register({ id, aliases, extensions, filenames }));
    disposables.push(monaco.languages.setTokensProvider(id, {
      getInitialState: () => new BuildLanguageState(initial()),
      tokenize(line, previous) {
        const { tokens, state } = scan(line, previous.value);
        return { tokens, endState: new BuildLanguageState(state) };
      },
    }));
  }
  configureMakefile();
  disposables.push({ dispose: () => makefileConfiguration?.dispose() });
  disposables.push(monaco.languages.setLanguageConfiguration("cmake", {
    ...COMMON_CONFIGURATION,
    indentationRules: CMAKE_INDENTATION,
  }));
  disposables.push(monaco.languages.registerFoldingRangeProvider("cmake", {
    provideFoldingRanges: (model, context, cancellation) => cmakeFoldingRanges(model, cancellation),
  }));

  disposables.push(monaco.editor.onDidCreateModel(track));
  disposables.push(monaco.editor.onDidChangeModelLanguage(event => track(event.model)));
  disposables.push(monaco.editor.onWillDisposeModel(model => {
    originalInsertSpaces.delete(model);
    contentListeners.get(model)?.dispose();
    contentListeners.delete(model);
    if (customPrefixModels.delete(model)) configureMakefile();
  }));
  monaco.editor.getModels().forEach(track);
  return { dispose() {
    [...originalInsertSpaces.keys()].forEach(untrack);
    disposables.forEach(item => item.dispose());
  } };
}
