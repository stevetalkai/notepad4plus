import test from "node:test";
import assert from "node:assert/strict";
import { initialCMakeState, scanCMakeLine } from "./cmakeScanner.js";
import { initialMakefileState, scanMakefileLine } from "./makefileScanner.js";
import { BuildLanguageState } from "./scannerSupport.js";
import { buildLanguageDocumentSymbols } from "./documentSymbols.js";
import { registerBuildLanguages } from "./index.js";
import { languageForName as resolveLanguageFromFileName } from "../editor/languageCatalog.js";
import { renderMarkdownHtml } from "../markdownPreview/core/renderer.js";

function scan(source, initial, scanLine) {
  let state = initial();
  const declarations = [];
  const tokens = [];
  source.split(/\r\n|\n|\r/u).forEach((line, index) => {
    const result = scanLine(line, state, index + 1);
    state = result.state;
    declarations.push(...result.declarations);
    tokens.push(result.tokens);
  });
  return { state, declarations, tokens };
}
function model(source, language) {
  const lines = source.split("\n");
  return { getLanguageId: () => language, getLineCount: () => lines.length, getLineContent: line => lines[line - 1] };
}
const monaco = {
  Range: class { constructor(startLineNumber, startColumn, endLineNumber, endColumn) {
    Object.assign(this, { startLineNumber, startColumn, endLineNumber, endColumn });
  } },
  languages: { SymbolKind: { Object: 18, Function: 11, Package: 3, Boolean: 16, Module: 1, Method: 5, Variable: 12 } },
};

// Minimal Monaco double: records the latest language configuration, folding providers and model events.
function fakeMonaco(models = []) {
  const state = { configurations: {}, folding: {}, listeners: {}, models };
  const noop = () => ({ dispose() {} });
  const listen = name => callback => { state.listeners[name] = callback; return noop(); };
  state.api = {
    languages: { IndentAction: { Indent: 1 }, register: noop, setTokensProvider: noop,
      setLanguageConfiguration(id, configuration) {
        state.configurations[id] = configuration;
        return { dispose() { if (state.configurations[id] === configuration) delete state.configurations[id]; } };
      },
      registerFoldingRangeProvider(id, provider) { state.folding[id] = provider; return noop(); } },
    editor: { getModels: () => models, onDidCreateModel: listen("create"), onWillDisposeModel: listen("dispose"),
      onDidChangeModelLanguage: listen("language") },
  };
  return state;
}
function editorModel(source, language) {
  let insertSpaces = true;
  const lines = () => source.split("\n");
  const listeners = [];
  return { getLanguageId: () => language(), getLineCount: () => lines().length, getLineContent: n => lines()[n - 1],
    getOptions: () => ({ insertSpaces }), updateOptions: options => { insertSpaces = options.insertSpaces; },
    isDisposed: () => false,
    findMatches: pattern => lines().filter(line => new RegExp(pattern, "u").test(line)),
    onDidChangeContent: callback => { listeners.push(callback); return { dispose() {} }; },
    edit(text, changedText = text, line = 1) {
      source = text;
      listeners.forEach(callback => callback({ changes: [{ text: changedText, range: { startLineNumber: line } }] }));
    },
    get insertSpaces() { return insertSpaces; } };
}

test("build file names and suffixes select their dedicated language", () => {
  for (const name of ["Makefile", "makefile", "GNUmakefile", "目录/测试.MK"]) {
    assert.equal(resolveLanguageFromFileName(name), "makefile", name);
  }
  for (const name of ["CMakeLists.txt", "CMAKELISTS.TXT", "cmake/FindThing.cmake"]) {
    assert.equal(resolveLanguageFromFileName(name), "cmake", name);
  }
  assert.equal(resolveLanguageFromFileName("notes.txt"), "plaintext");
  assert.equal(resolveLanguageFromFileName("script.sh"), "shell");
});

test("Makefile distinguishes rules from assignments, recipes, comments and define bodies", () => {
  const source = [
    "NAME := not:a:target", "OTHER ::= no:target", "LAST :::= no:target", "X != echo no:target",
    "# fake: target", "define SCRIPT", "fake: target", "define NESTED", "nested: no", "endef", "endef",
    "all clean: main.o", '\t@echo "fake: target"', "test::", "one two &: prereq", "%.o: %.c",
    "$(BIN): source", "real: CFLAGS := -g",
  ].join("\n");
  const result = scan(source, initialMakefileState, scanMakefileLine);
  assert.deepEqual(result.declarations.map(item => item.name), ["all", "clean", "test", "one", "two", "%.o", "$(BIN)", "real"]);
  assert.equal(result.declarations[1].column, 5);
  assert.equal(result.declarations[0].line, 12);
  assert.ok(result.tokens[0].some(token => token.scopes === "variable"));
  assert.ok(result.tokens[11].some(token => token.scopes === "type.identifier"));
  assert.ok(result.tokens[4].some(token => token.scopes === "comment"));
});

test("Makefile continues headers, handles Unicode positions and changes recipe prefixes", () => {
  const source = ["中文 \\", " next: deps", ".RECIPEPREFIX := >", "all:", ">echo fake: target",
    ".RECIPEPREFIX := !", "test:", "!echo fake2: target", ".RECIPEPREFIX :=", "end:", "\techo fake3: target"].join("\n");
  const result = scan(source, initialMakefileState, scanMakefileLine);
  assert.deepEqual(result.declarations.map(item => [item.name, item.line, item.column]), [
    ["中文", 1, 1], ["next", 2, 2], ["all", 4, 1], ["test", 7, 1], ["end", 10, 1],
  ]);
});

test("unresolved recipe prefixes conservatively stop target extraction until a literal reset", () => {
  const result = scan(".RECIPEPREFIX := $(PREFIX)\n>echo false: target\n.RECIPEPREFIX := >\nreal:\n>echo false2: target", initialMakefileState, scanMakefileLine);
  assert.deepEqual(result.declarations.map(item => item.name), ["real"]);
});

test("Makefile permits directive names as targets and escaped spaces in filenames", () => {
  const result = scan("include: deps\ndefine: deps\nendef: deps\nelse: deps\npath\\ with\\ spaces: source\n# comment \\\nnot_a_target: no", initialMakefileState, scanMakefileLine);
  assert.deepEqual(result.declarations.map(item => item.name), ["include", "define", "endef", "else", "path with spaces"]);
});

test("CMake recognizes multiline declarations and skips quoted and bracket content", () => {
  const source = [
    "#[=[", "add_executable(fake fake.cpp)", "]=]",
    'message("add_library(fake2 STATIC file.cpp)")',
    "message([==[", "add_custom_target(fake3)", "]==])",
    "ADD_EXECUTABLE(", "  demo", "  main.cpp", ")",
    "add_library(core STATIC core.cpp)", "add_library(App::Core ALIAS core)",
    "add_library(External UNKNOWN IMPORTED)", "add_custom_target(check COMMAND echo ok)",
    "function(setup name)", "endfunction()", "macro(configure name)", "endmacro()",
    "project(NotATarget)", "target_link_libraries(demo PRIVATE core)",
    "add_custom_command(TARGET demo POST_BUILD COMMAND echo hi)", "add_library(${NAME} INTERFACE)",
  ].join("\n");
  const result = scan(source, initialCMakeState, scanCMakeLine);
  assert.deepEqual(result.declarations.map(item => item.name), ["demo", "core", "App::Core", "External", "check", "setup", "configure", "NotATarget", "${NAME}"]);
  assert.equal(result.declarations[0].line, 9);
  assert.equal(result.declarations[0].column, 3);
  assert.match(result.declarations[2].detail, /ALIAS/u);
  assert.match(result.declarations[3].detail, /IMPORTED/u);
  assert.equal(result.declarations[5].kind, "Function");
  assert.ok(result.tokens[0].every(token => token.scopes === "comment"));
  assert.ok(result.tokens.at(-1).some(token => token.scopes === "variable"));
});

test("CMake bracket lengths, escaped quotes and nested parentheses do not leak false symbols", () => {
  const source = 'message([=[ ]] add_library(fake) ]=])\nmessage("quoted \\" add_library(fake2)")\nif((TRUE))\nadd_library("real" INTERFACE)\nendif()';
  const result = scan(source, initialCMakeState, scanCMakeLine);
  assert.deepEqual(result.declarations.map(item => item.name), ["real"]);
  const unfinished = scan('message("unfinished\nadd_library(fake)', initialCMakeState, scanCMakeLine);
  assert.equal(unfinished.declarations.length, 0);
  assert.equal(unfinished.state.mode, "quoted");
});

test("token states clone independently and recover when a preceding comment is edited", () => {
  const before = new BuildLanguageState(scanCMakeLine("#[=[", initialCMakeState()).state);
  const copied = before.clone();
  assert.ok(before.equals(copied));
  copied.value.close = "]]";
  assert.ok(!before.equals(copied));
  assert.equal(scanCMakeLine("add_library(fake)", before.value).declarations.length, 0);
  assert.equal(scanCMakeLine("add_library(real)", initialCMakeState()).declarations[0].name, "real");
});

test("document symbols use real rule positions, merge phony declarations and support cancellation", () => {
  const symbols = buildLanguageDocumentSymbols(monaco, model(".PHONY: all clean\nall: deps\nclean:\n", "makefile"));
  assert.deepEqual(symbols.map(item => [item.name, item.range.startLineNumber, item.detail]), [["all", 2, ".PHONY"], ["clean", 3, ".PHONY"]]);
  assert.deepEqual(buildLanguageDocumentSymbols(monaco, model("add_library(core STATIC x)", "cmake"), { isCancellationRequested: true }), []);
  assert.equal(buildLanguageDocumentSymbols(monaco, model("plain", "plaintext")), null);
  const many = Array.from({ length: 600 }, (_, i) => `target${i}:`).join("\n");
  assert.equal(buildLanguageDocumentSymbols(monaco, model(many, "makefile")).length, 500);
});

test("Makefile indentation changes only its own models and restores on language change", () => {
  let language = "makefile";
  const current = editorModel("all:", () => language);
  const fake = fakeMonaco([current]);
  const registration = registerBuildLanguages(fake.api);
  assert.equal(current.insertSpaces, false);
  language = "cmake"; fake.listeners.language({ model: current });
  assert.equal(current.insertSpaces, true);
  language = "makefile"; fake.listeners.language({ model: current });
  registration.dispose();
  assert.equal(current.insertSpaces, true);
});

test("Markdown highlights build languages without removing existing language rules", async () => {
  for (const [name, content] of [["CMakeLists.txt", "add_library(core STATIC core.cpp)"], ["module.cmake", "set(NAME core)"], ["Makefile", "all: deps\n\techo hello"]]) {
    const language = resolveLanguageFromFileName(name);
    const html = await renderMarkdownHtml(`\`\`\`${language}\n${content}\n\`\`\``);
    assert.match(html, /hljs-/u, name);
  }
  assert.match(await renderMarkdownHtml("```javascript\nconst message = 'hello';\n```"), /hljs-keyword/u);
});

test("CMake flow-control commands use a distinct scope and extra operators are keywords", () => {
  const { tokens } = scan("if(NOT EXISTS ${X})\nendif()", initialCMakeState, scanCMakeLine);
  const scopes = line => tokens[line].map(token => token.scopes);
  assert.ok(scopes(0).includes("keyword.control"));
  assert.ok(scopes(1).includes("keyword.control"));
  assert.ok(scopes(0).filter(scope => scope === "keyword").length >= 1);
  assert.ok(!scan("add_library(a)", initialCMakeState, scanCMakeLine).tokens[0].some(token => token.scopes === "keyword.control"));
});

test("Makefile registers block folding markers", () => {
  const make = fakeMonaco();
  registerBuildLanguages(make.api);
  const markers = make.configurations.makefile.folding.markers;
  assert.ok(markers.start.test("ifeq ($(A),b)") && markers.start.test("define X") && markers.end.test("endef") && !markers.start.test("ifeqx"));
});

test("CMake folding is scanner based: any letter case, ignoring commands in comments and strings", () => {
  const fake = fakeMonaco();
  registerBuildLanguages(fake.api);
  const ranges = source => fake.folding.cmake.provideFoldingRanges(model(source, "cmake"), {}, {});
  assert.deepEqual(ranges("IF(A)\n  FOREACH(x a b)\n  ENDFOREACH()\nENDIF()"),
    [{ start: 2, end: 3 }, { start: 1, end: 4 }]);
  // A bracket comment mentioning endif() must not close the block; a stray end command is ignored.
  assert.deepEqual(ranges("if(A)\n#[[\nendif()\n]]\nmessage(\"endif()\")\nendif()\nendfunction()"), [{ start: 1, end: 6 }, { start: 2, end: 4 }]);
  assert.deepEqual(ranges("function(f)\nif(A)\nendfunction()"), [{ start: 1, end: 3 }]);
  assert.deepEqual(ranges("if(A) endif()"), []);
  assert.deepEqual(fake.folding.cmake.provideFoldingRanges(model("if(A)\nendif()", "cmake"), {}, { isCancellationRequested: true }), []);
  assert.equal(fake.configurations.cmake.folding, undefined);
});

test("CMake outline includes project, option, subdirectory, package and test entries", () => {
  const source = "project(Demo VERSION 1.0)\noption(USE_X \"x\" ON)\nadd_subdirectory(src)\nfind_package(Qt6 REQUIRED)\nadd_test(NAME unit COMMAND runner)\nadd_test(old_style runner)\nadd_executable(app main.c)";
  const symbols = buildLanguageDocumentSymbols(monaco, model(source, "cmake"));
  assert.deepEqual(symbols.map(item => [item.name, item.detail, item.kind]), [
    ["Demo", "project", 3], ["USE_X", "option", 16], ["src", "add_subdirectory", 1],
    ["Qt6", "find_package", 3], ["unit", "add_test", 5], ["old_style", "add_test", 5],
    ["app", "add_executable", 18]]);
});

test("Makefile highlights extended built-in functions and special targets", () => {
  const { tokens } = scan(".PHONY: all\nall:\n\t@echo hi\nX := $(abspath a) $(info hi) $(error x)", initialMakefileState, scanMakefileLine);
  assert.ok(tokens[0].some(token => token.startIndex === 0 && token.scopes === "keyword"));
  const functions = tokens[3].filter(token => token.scopes === "keyword");
  assert.equal(functions.length, 3);
  assert.ok(tokens[1].some(token => token.scopes === "type.identifier"));
});

test("build languages configure automatic indentation", () => {
  const fake = fakeMonaco();
  registerBuildLanguages(fake.api);
  const configurations = fake.configurations;
  const [{ beforeText, action }] = configurations.makefile.onEnterRules;
  assert.equal(action.indentAction, 1);
  for (const line of ["all: deps", ".c.o:", ".SUFFIXES2: x", "build/%.o: %.c", "a b: c # note"]) assert.ok(beforeText.test(line), line);
  for (const line of [".PHONY: all", ".SUFFIXES: .c .o", ".DEFAULT_GOAL := all", "CC := gcc", "X = a:b", "\techo a: b", "# note: x", "OBJ = $(SRC:.c=.o)", "  indented: no"]) assert.ok(!beforeText.test(line), line);
  const rules = configurations.cmake.indentationRules;
  for (const line of ["if(A)", "  FOREACH(x IN ITEMS a b)", "else()", "function(f) # c"]) assert.ok(rules.increaseIndentPattern.test(line), line);
  for (const line of ["if(A", "add_library(a)", "endif()"]) assert.ok(!rules.increaseIndentPattern.test(line), line);
  for (const line of ["endif()", "  ENDFUNCTION ()", "else()"]) assert.ok(rules.decreaseIndentPattern.test(line), line);
  assert.ok(!rules.decreaseIndentPattern.test("endif_x"));
});

test("CMake outline lists cache variables even when CACHE is a late argument", () => {
  const source = "set(PLAIN 1)\nset(MY_FLAG ON CACHE BOOL \"doc\" FORCE)\nset(\n  LONG_ONE a b c d e f g h i\n  CACHE STRING \"x\")\nset(AFTER 2)";
  const symbols = buildLanguageDocumentSymbols(monaco, model(source, "cmake"));
  assert.deepEqual(symbols.map(item => [item.name, item.detail, item.kind]), [
    ["MY_FLAG", "set · CACHE", 12], ["LONG_ONE", "set · CACHE", 12]]);
});

test("a custom .RECIPEPREFIX turns Makefile auto-indent off until it is removed", () => {
  const plain = editorModel("all:\n\tbuild", () => "makefile");
  const custom = editorModel(".RECIPEPREFIX := >\nall:\n> build", () => "makefile");
  const fake = fakeMonaco([plain]);
  registerBuildLanguages(fake.api);
  assert.ok(fake.configurations.makefile.onEnterRules);
  fake.listeners.create(custom);
  assert.equal(fake.configurations.makefile.onEnterRules, undefined);
  custom.edit("all:\n\tbuild");
  assert.ok(fake.configurations.makefile.onEnterRules);
  custom.edit(".RECIPEPREFIX = >");
  assert.equal(fake.configurations.makefile.onEnterRules, undefined);
  fake.listeners.dispose(custom);
  assert.ok(fake.configurations.makefile.onEnterRules);
});

test("typing .RECIPEPREFIX character by character is detected", () => {
  const typed = editorModel("all:", () => "makefile");
  const fake = fakeMonaco([typed]);
  registerBuildLanguages(fake.api);
  assert.ok(fake.configurations.makefile.onEnterRules);
  let line = "";
  for (const character of ".RECIPEPREFIX := >") {
    line += character;
    typed.edit(`${line}\nall:`, character, 1);
  }
  assert.equal(fake.configurations.makefile.onEnterRules, undefined);
});

test("CMake folding keeps multi-line calls and bracket comments foldable", () => {
  const fake = fakeMonaco();
  registerBuildLanguages(fake.api);
  const ranges = source => fake.folding.cmake.provideFoldingRanges(model(source, "cmake"), {}, {});
  const result = ranges("add_executable(\n  app\n  main.cpp\n)\n#[[\nnote\n]]\nif(\n  A\n)\nendif()");
  assert.deepEqual(result.sort((a, b) => a.start - b.start), [
    { start: 1, end: 4 }, { start: 5, end: 7 }, { start: 8, end: 11 }]);
  assert.deepEqual(ranges("message(a)\nmessage(b)"), []);
});
