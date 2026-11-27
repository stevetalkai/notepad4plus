import { lineTokens } from "./scannerSupport.js";

const DIRECTIVES = /^(?:(?:override|export|private)\s+)*(define|endef|ifeq|ifneq|ifdef|ifndef|else|endif|include|-include|sinclude|export|unexport|override|private|vpath)(?=\s|$)/u;
export const SPECIAL_TARGETS = new Set([".PHONY", ".SUFFIXES", ".DEFAULT", ".PRECIOUS", ".INTERMEDIATE", ".SECONDARY",
  ".SECONDEXPANSION", ".DELETE_ON_ERROR", ".IGNORE", ".LOW_RESOLUTION_TIME", ".SILENT", ".EXPORT_ALL_VARIABLES",
  ".NOTPARALLEL", ".ONESHELL", ".POSIX", ".DEFAULT_GOAL", ".NOTINTERMEDIATE"]);
const MAX_HEADER_LENGTH = 128 * 1024;

export function initialMakefileState() {
  return { prefix: "\t", uncertainPrefix: false, defineDepth: 0, inRule: false,
    recipeContinuation: false, pending: "", locations: [], pendingOverflow: false };
}

// Keep positions but mask variable references and escaped characters before finding separators.
function structuralText(text) {
  // Use UTF-16 offsets throughout: Monaco columns also use UTF-16.
  const output = text.split("");
  const closes = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") { output[i] = "_"; if (i + 1 < text.length) output[++i] = "_"; continue; }
    if (text[i] === "$" && (text[i + 1] === "(" || text[i + 1] === "{")) {
      closes.push(text[i + 1] === "(" ? ")" : "}"); output[i] = "_"; output[++i] = "_"; continue;
    }
    if (closes.length) {
      const close = closes.at(-1);
      if (text[i] === (close === ")" ? "(" : "{")) closes.push(close);
      else if (text[i] === close) closes.pop();
      output[i] = "_"; continue;
    }
    if (text[i] === "#") { output.fill(" ", i); break; }
  }
  return output.join("");
}

function headerInfo(text) {
  const structure = structuralText(text);
  const separator = structure.search(/[:=]/u);
  if (separator < 0 || structure[separator] === "=") return { structure, targets: [] };
  // :=, ::= and :::= are assignments, not target separators.
  if (/^:{1,3}=/u.test(structure.slice(separator))) return { structure, targets: [] };
  const directive = structure.trimStart().match(DIRECTIVES);
  if (directive) return { structure, targets: [] };
  let end = separator;
  if (structure[end - 1] === "&") end--;
  const targets = [...structure.slice(0, end).matchAll(/\S+/gu)].map(match => ({
    name: text.slice(match.index, match.index + match[0].length).replace(/\\(.)/gu, "$1"),
    offset: match.index,
    length: match[0].length,
  }));
  const rule = structure.slice(separator).match(/^:{1,2}/u)[0];
  return { structure, separator, rule, targets };
}

function sourcePosition(locations, offset) {
  const location = [...locations].reverse().find(item => item.offset <= offset);
  return { line: location?.line || 0, column: offset - (location?.offset || 0) + 1 };
}

function colorLine(line, recipe, info) {
  const spans = [];
  if (recipe) spans.push([0, line.length, "string"]);
  else {
    info.targets.forEach(target => spans.push([target.offset, target.offset + target.name.length,
      SPECIAL_TARGETS.has(target.name) ? "keyword" : "type.identifier"]));
    const directive = line.trimStart().match(DIRECTIVES);
    if (directive) spans.push([line.indexOf(directive[0]), line.indexOf(directive[0]) + directive[0].length, "keyword"]);
    const assignment = info.structure.match(/^\s*(?:(?:override|export|private)\s+)*([^:=+?!\s]+)\s*(?::{1,3}=|[+?!]?=)/u);
    if (assignment) {
      const offset = line.indexOf(assignment[1]);
      spans.push([offset, offset + assignment[1].length, "variable"]);
    }
  }
  let quote = "";
  for (let i = 0; i < line.length;) {
    const start = i;
    if (line[i] === "\\") { i += Math.min(2, line.length - i); continue; }
    if (line[i] === "$" && (line[i + 1] === "(" || line[i + 1] === "{")) {
      const close = line[i + 1] === "(" ? ")" : "}";
      let depth = 1;
      i += 2;
      while (i < line.length && depth) {
        if (line[i] === (close === ")" ? "(" : "{")) depth++;
        if (line[i++] === close) depth--;
      }
      spans.push([start, i, "variable"]);
      const fn = line.slice(start).match(/^\$\((shell|wildcard|patsubst|subst|foreach|call|eval|if|or|and|let|filter|filter-out|findstring|sort|strip|addprefix|addsuffix|dir|notdir|basename|suffix|word|wordlist|words|firstword|lastword|join|abspath|realpath|origin|flavor|value|info|warning|error|file|guile)\b/u);
      if (fn) spans.push([start + 2, start + 2 + fn[1].length, "keyword"]);
      continue;
    }
    if (line[i] === "$" && i + 1 < line.length) { spans.push([i, i + 2, "variable"]); i += 2; continue; }
    if (recipe && (line[i] === '"' || line[i] === "'")) { quote = quote === line[i] ? "" : quote || line[i]; i++; continue; }
    if (line[i] === "#" && (!recipe || !quote)) { spans.push([i, line.length, "comment"]); break; }
    if (/[=:&|;]/u.test(line[i])) spans.push([i, i + 1, "operator"]);
    i++;
  }
  return lineTokens(spans, line.length);
}

export function scanMakefileLine(line, previous, lineNumber = 0) {
  const state = JSON.parse(JSON.stringify(previous));
  const declarations = [];
  const ownInfo = headerInfo(line);
  const directive = line.trimStart().match(DIRECTIVES)?.[1];
  const continued = /(?:^|[^\\])(?:\\\\)*\\$/u.test(line);
  const recipe = state.recipeContinuation || (!state.pending && state.inRule && line.startsWith(state.prefix));
  if (state.defineDepth > 0) {
    if (directive === "define") state.defineDepth++;
    else if (directive === "endef") state.defineDepth--;
    return { state, tokens: lineTokens([[0, line.length, directive ? "keyword" : "string"]], line.length), declarations };
  }
  if (recipe) {
    state.recipeContinuation = continued;
    return { state, tokens: colorLine(line, true, ownInfo), declarations };
  }
  if (!state.pending && directive === "define") {
    state.defineDepth = 1;
    state.inRule = false;
    return { state, tokens: colorLine(line, false, ownInfo), declarations };
  }
  const offset = state.pending.length;
  if (!state.pendingOverflow) {
    state.locations.push({ offset, line: lineNumber });
    state.pending += continued ? line.slice(0, -1) + " " : line;
    if (state.pending.length > MAX_HEADER_LENGTH) {
      state.pendingOverflow = true; state.pending = ""; state.locations = [];
    }
  }
  if (!continued) {
    const text = state.pending;
    const info = headerInfo(text);
    const prefixAssignment = text.match(/^\s*\.RECIPEPREFIX\s*(:{1,3}=|[?+!]?=)\s*(.*)$/u);
    if (prefixAssignment) {
      const value = prefixAssignment[2].split("#", 1)[0];
      state.uncertainPrefix = value.includes("$") || /^[?+!]/u.test(prefixAssignment[1]);
      if (!state.uncertainPrefix) state.prefix = value[0] || "\t";
    }
    if (!state.pendingOverflow && !state.uncertainPrefix && info.targets.length) {
      const phony = info.targets.length === 1 && info.targets[0].name === ".PHONY";
      const targets = phony
        ? [...info.structure.slice(info.separator + 1).matchAll(/\S+/gu)].map(match => ({
          name: text.slice(info.separator + 1 + match.index, info.separator + 1 + match.index + match[0].length).replace(/\\(.)/gu, "$1"),
          offset: info.separator + 1 + match.index,
          length: match[0].length,
        }))
        : info.targets;
      for (const target of targets) {
        declarations.push({ name: target.name, ...sourcePosition(state.locations, target.offset),
          length: target.length,
          detail: phony ? ".PHONY" : target.name.includes("%") ? `${info.rule} · %` : info.rule,
          kind: "Object", phonyDeclaration: phony });
      }
      state.inRule = true;
    } else if (text.trim() && !text.trimStart().startsWith("#") && !directive) state.inRule = false;
    state.pending = ""; state.locations = []; state.pendingOverflow = false;
  }
  return { state, tokens: colorLine(line, false, ownInfo), declarations };
}
