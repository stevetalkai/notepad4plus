import { lineTokens } from "./scannerSupport.js";

const TARGET_COMMANDS = new Set(["add_executable", "add_library", "add_custom_target"]);
const DEFINITIONS = new Set(["function", "macro"]);
const PARAMETERS = new Set([
  "STATIC", "SHARED", "MODULE", "OBJECT", "INTERFACE", "IMPORTED", "GLOBAL", "ALIAS",
  "PUBLIC", "PRIVATE", "REQUIRED", "OPTIONAL", "CONFIG", "ALL", "COMMAND", "DEPENDS",
  "OUTPUT", "BYPRODUCTS", "SOURCES", "WORKING_DIRECTORY", "COMMENT", "VERBATIM",
  "EXCLUDE_FROM_ALL", "WIN32", "MACOSX_BUNDLE", "ON", "OFF", "TRUE", "FALSE",
  "TARGET", "FILES", "DIRECTORY", "PROPERTIES", "COMPONENTS", "STREQUAL", "MATCHES",
  "NOT", "AND", "OR", "EXISTS", "DEFINED", "IN_LIST", "VERSION_LESS", "VERSION_GREATER",
  "VERSION_EQUAL", "EQUAL", "LESS", "GREATER", "STRLESS", "STRGREATER",
]);
// Flow-control commands get their own scope so themes can distinguish them from ordinary calls.
const CONTROL_COMMANDS = new Set([
  "if", "elseif", "else", "endif", "foreach", "endforeach", "while", "endwhile",
  "function", "endfunction", "macro", "endmacro", "block", "endblock", "return", "break", "continue",
]);

export function initialCMakeState() {
  return { mode: "normal", close: "", depth: 0, command: "", head: null,
    args: [], cache: false, commentStart: 0, arg: "", argStarted: false, argPosition: null, reference: [], returnMode: "normal" };
}

function beginArgument(state, line, column) {
  if (state.argStarted) return;
  state.argStarted = true;
  state.argPosition = { line, column };
}

function append(state, text) {
  // Only declaration names and a few option words are needed; bound unfinished input.
  if (state.arg.length < 2048) state.arg += text.slice(0, 2048 - state.arg.length);
}

function finishArgument(state) {
  if (!state.argStarted) return;
  // The CACHE keyword of set() may follow more arguments than the bounded list keeps.
  if (state.command === "set" && state.arg === "CACHE") state.cache = true;
  if (state.args.length < 8) state.args.push({ name: state.arg, ...state.argPosition });
  state.arg = "";
  state.argStarted = false;
  state.argPosition = null;
}

// Navigation-only commands: command -> symbol kind (first argument names the symbol).
const NAMED_COMMANDS = { project: "Package", option: "Boolean", add_subdirectory: "Module", find_package: "Package" };

function declaration(state) {
  const command = state.command;
  let first = state.args[0];
  if (command === "add_test" && first?.name === "NAME") first = state.args[1];
  if (!first?.name) return [];
  if (NAMED_COMMANDS[command]) return [{ ...first, detail: command, kind: NAMED_COMMANDS[command] }];
  if (command === "set" && state.cache) return [{ ...first, detail: "set · CACHE", kind: "Variable" }];
  if (command === "add_test") return [{ ...first, detail: command, kind: "Method" }];
  if (!(TARGET_COMMANDS.has(command) || DEFINITIONS.has(command))) return [];
  const modifiers = state.args.slice(1).map(arg => arg.name).filter(name => PARAMETERS.has(name));
  return [{ ...first, detail: [command, ...modifiers].join(" · "),
    kind: DEFINITIONS.has(command) ? "Function" : "Object" }];
}

export function scanCMakeLine(line, previous, lineNumber = 0) {
  const state = JSON.parse(JSON.stringify(previous));
  const spans = [];
  const declarations = [];
  const commands = [];
  const calls = [];
  const comments = [];
  let i = 0;
  while (i < line.length) {
    const start = i;
    if (state.mode === "bracket" || state.mode === "bracketComment") {
      const end = line.indexOf(state.close, i);
      const stop = end < 0 ? line.length : end + state.close.length;
      spans.push([i, stop, state.mode === "bracket" ? "string" : "comment"]);
      if (state.mode === "bracket") append(state, line.slice(i, end < 0 ? stop : end));
      i = stop;
      if (end < 0) break;
      if (state.mode === "bracketComment" && state.commentStart < lineNumber) {
        comments.push({ start: state.commentStart, end: lineNumber });
      }
      if (state.mode === "bracket") finishArgument(state);
      state.mode = "normal";
      continue;
    }
    if (state.mode === "reference") {
      while (i < line.length && state.reference.length) {
        const nested = line.slice(i).match(/^\$(?:ENV|CACHE)?\{|^\$</u);
        if (nested) {
          state.reference.push(nested[0].endsWith("{") ? "}" : ">");
          append(state, nested[0]); i += nested[0].length;
        } else {
          const character = line[i++];
          append(state, character);
          if (character === state.reference.at(-1)) state.reference.pop();
        }
      }
      spans.push([start, i, "variable"]);
      if (!state.reference.length) state.mode = state.returnMode;
      continue;
    }
    const reference = line.slice(i).match(/^\$(?:ENV|CACHE)?\{|^\$</u);
    if (reference && state.depth > 0) {
      beginArgument(state, lineNumber, i + 1);
      append(state, reference[0]);
      state.returnMode = state.mode;
      state.mode = "reference";
      state.reference = [reference[0].endsWith("{") ? "}" : ">"];
      i += reference[0].length;
      spans.push([start, i, "variable"]);
      continue;
    }
    if (state.mode === "quoted") {
      while (i < line.length) {
        if (line[i] === "\\") { append(state, line.slice(i, i + 2)); i += Math.min(2, line.length - i); }
        else if (line[i] === '"') { i++; state.mode = "normal"; finishArgument(state); break; }
        else if (line[i] === "$" && /^\$(?:ENV|CACHE)?\{|^\$</u.test(line.slice(i))) break;
        else append(state, line[i++]);
      }
      spans.push([start, i, "string"]);
      continue;
    }
    const bracket = line.slice(i).match(/^(#?)\[(=*)\[/u);
    if (bracket) {
      if (bracket[1]) { finishArgument(state); state.mode = "bracketComment"; state.commentStart = lineNumber; }
      else { beginArgument(state, lineNumber, i + 1); state.mode = "bracket"; }
      state.close = `]${bracket[2]}]`;
      i += bracket[0].length;
      spans.push([start, i, bracket[1] ? "comment" : "string"]);
      continue;
    }
    if (line[i] === "#") { finishArgument(state); spans.push([i, line.length, "comment"]); break; }
    if (/\s/u.test(line[i])) { finishArgument(state); i++; continue; }
    if (state.depth === 0) {
      const command = line.slice(i).match(/^([A-Za-z_][\w]*)[ \t]*\(/u);
      if (command) {
        state.command = command[1].toLowerCase();
        state.head = { line: lineNumber, column: i + 1 };
        commands.push({ name: state.command, line: lineNumber });
        state.args = [];
        state.cache = false;
        state.depth = 1;
        spans.push([i, i + command[1].length, CONTROL_COMMANDS.has(state.command) ? "keyword.control" : "keyword"]);
        i += command[0].length;
      } else i++;
      continue;
    }
    if (line[i] === '"') {
      beginArgument(state, lineNumber, i + 1); state.mode = "quoted";
      spans.push([i, ++i, "string"]); continue;
    }
    if (line[i] === "(" || line[i] === ")") {
      finishArgument(state);
      state.depth += line[i] === "(" ? 1 : -1;
      spans.push([i, i + 1, "delimiter.parenthesis"]);
      i++;
      if (!state.depth) {
        declarations.push(...declaration(state));
        calls.push({ name: state.command, start: state.head.line, end: lineNumber });
        state.command = ""; state.args = []; state.head = null;
      }
      continue;
    }
    beginArgument(state, lineNumber, i + 1);
    if (line[i] === "\\") {
      append(state, line.slice(i, i + 2)); spans.push([i, Math.min(line.length, i + 2), "string.escape"]);
      i += Math.min(2, line.length - i); continue;
    }
    const word = line.slice(i).match(/^[^\s()#"\\$]+/u)?.[0] || line[i];
    append(state, word);
    if (PARAMETERS.has(word)) spans.push([i, i + word.length, "keyword"]);
    else if (/^\d+(?:\.\d+)*$/u.test(word)) spans.push([i, i + word.length, "number"]);
    i += word.length;
  }
  if (state.mode === "normal") finishArgument(state);
  else if (state.mode !== "bracketComment") append(state, "\n");
  return { state, tokens: lineTokens(spans, line.length), declarations, commands, calls, comments };
}
