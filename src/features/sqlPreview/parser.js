// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/sqlPreview/parser.js.
const SQL_LANGUAGE_ID = "sql";
const COLUMN_CONSTRAINT_KEYWORDS = new Set([
  "PRIMARY",
  "NOT",
  "NULL",
  "DEFAULT",
  "UNIQUE",
  "REFERENCES",
  "CHECK",
  "COLLATE",
  "GENERATED",
  "CONSTRAINT",
  "AUTO_INCREMENT",
  "AUTOINCREMENT",
]);
const TABLE_CONSTRAINT_KEYWORDS = new Set([
  "PRIMARY",
  "FOREIGN",
  "UNIQUE",
  "CHECK",
  "CONSTRAINT",
  "EXCLUDE",
]);

export function isSQLModel(model) {
  return model?.getLanguageId?.() === SQL_LANGUAGE_ID;
}

export function parseSQLTablePreviews(source) {
  if (typeof source !== "string" || !source.trim()) {
    return [];
  }

  const statements = splitStatements(tokenizeSQL(source));
  const previews = statements.flatMap(tokens => {
    const first = keyword(tokens[0]);
    if (first === "CREATE") {
      const preview = parseCreateTable(source, tokens);
      return preview ? [preview] : [];
    }
    if (first === "INSERT") {
      const preview = parseInsert(source, tokens);
      return preview ? [preview] : [];
    }
    if (first === "DELETE") {
      const preview = parseDelete(source, tokens);
      return preview ? [preview] : [];
    }
    if (first === "UPDATE") {
      const preview = parseUpdate(source, tokens);
      return preview ? [preview] : [];
    }
    return [];
  });

  const schemas = new Map();
  previews.filter(item => item.kind === "create").forEach(item => {
    schemas.set(normalizeTableName(item.lookupName), item.columns);
    schemas.set(normalizeTableName(lastTableNamePart(item.lookupName)), item.columns);
  });

  return previews.map(preview => enrichWithSchema(preview, schemas));
}

function tokenizeSQL(source) {
  const tokens = [];
  let index = 0;

  while (index < source.length) {
    const character = source[index];
    const next = source[index + 1] || "";

    if (/\s/u.test(character)) {
      index += 1;
      continue;
    }
    if ((character === "-" && next === "-") || character === "#") {
      index = skipLineComment(source, index + (character === "#" ? 1 : 2));
      continue;
    }
    if (character === "/" && next === "*") {
      index = skipBlockComment(source, index + 2);
      continue;
    }
    if (character === "'") {
      const end = scanQuoted(source, index, "'", "'");
      tokens.push(makeToken("string", source, index, end));
      index = end;
      continue;
    }
    if (character === '"' || character === "`") {
      const end = scanQuoted(source, index, character, character);
      tokens.push(makeToken("identifier", source, index, end, unquoteIdentifier));
      index = end;
      continue;
    }
    if (character === "[") {
      const end = scanQuoted(source, index, "]", "]");
      tokens.push(makeToken("identifier", source, index, end, unquoteIdentifier));
      index = end;
      continue;
    }
    if (isWordStartCharacter(character)) {
      const start = index;
      index += 1;
      while (index < source.length && isWordCharacter(source[index])) {
        index += 1;
      }
      tokens.push(makeToken("word", source, start, index));
      continue;
    }
    if (/[0-9]/u.test(character)) {
      const start = index;
      index += 1;
      while (index < source.length && /[0-9a-fA-FxX._]/u.test(source[index])) {
        index += 1;
      }
      tokens.push(makeToken("number", source, start, index));
      continue;
    }

    tokens.push(makeToken("symbol", source, index, index + 1));
    index += 1;
  }

  return tokens;
}

function makeToken(type, source, start, end, valueTransform = value => value) {
  const raw = source.slice(start, end);
  return { type, raw, value: valueTransform(raw), start, end };
}

function skipLineComment(source, index) {
  while (index < source.length && source[index] !== "\n" && source[index] !== "\r") {
    index += 1;
  }
  return index;
}

function skipBlockComment(source, index) {
  let depth = 1;
  while (index < source.length && depth > 0) {
    if (source[index] === "/" && source[index + 1] === "*") {
      depth += 1;
      index += 2;
    } else if (source[index] === "*" && source[index + 1] === "/") {
      depth -= 1;
      index += 2;
    } else {
      index += 1;
    }
  }
  return index;
}

function scanQuoted(source, start, closingQuote, escapedQuote) {
  let index = start + 1;
  while (index < source.length) {
    if (source[index] === closingQuote) {
      if (source[index + 1] === escapedQuote) {
        index += 2;
        continue;
      }
      return index + 1;
    }
    if (source[index] === "\\" && closingQuote !== "]" && index + 1 < source.length) {
      index += 2;
    } else {
      index += 1;
    }
  }
  return source.length;
}

function unquoteIdentifier(raw) {
  if (raw.startsWith("[") && raw.endsWith("]")) {
    return raw.slice(1, -1).replaceAll("]]", "]");
  }
  if (raw.length >= 2) {
    const quote = raw[0];
    return raw.slice(1, -1).replaceAll(quote + quote, quote);
  }
  return raw;
}

function isWordStartCharacter(character) {
  if (!character) return false;
  const code = character.charCodeAt(0);
  return /[A-Za-z_$@]/u.test(character) || code > 127;
}

function isWordCharacter(character) {
  if (!character) return false;
  return isWordStartCharacter(character) || /[0-9]/u.test(character);
}

function splitStatements(tokens) {
  const statements = [];
  let start = 0;
  tokens.forEach((token, index) => {
    if (token.raw !== ";") return;
    if (index > start) statements.push(tokens.slice(start, index));
    start = index + 1;
  });
  if (start < tokens.length) statements.push(tokens.slice(start));
  return statements.filter(statement => statement.length > 0);
}

function parseCreateTable(source, tokens) {
  const tableKeywordIndex = tokens.findIndex((token, index) => index > 0 && keyword(token) === "TABLE");
  if (tableKeywordIndex < 0) return null;

  let nameIndex = tableKeywordIndex + 1;
  while (["IF", "NOT", "EXISTS"].includes(keyword(tokens[nameIndex]))) nameIndex += 1;
  const table = readQualifiedName(tokens, nameIndex);
  if (!table) return null;

  const openIndex = tokens.findIndex((token, index) => index >= table.nextIndex && token.raw === "(");
  const closeIndex = openIndex >= 0 ? matchingParenthesis(tokens, openIndex) : -1;
  if (openIndex < 0 || closeIndex < 0) return null;

  const columns = splitTopLevel(tokens.slice(openIndex + 1, closeIndex), ",")
    .map(group => parseColumn(source, group))
    .filter(Boolean);

  return basePreview("create", table, tokens, { columns });
}

function parseColumn(source, tokens) {
  if (!tokens.length || TABLE_CONSTRAINT_KEYWORDS.has(keyword(tokens[0]))) return null;
  const nameToken = tokens[0];
  if (!isNameToken(nameToken)) return null;

  let constraintIndex = tokens.length;
  for (let index = 1; index < tokens.length; index += 1) {
    if (COLUMN_CONSTRAINT_KEYWORDS.has(keyword(tokens[index]))) {
      constraintIndex = index;
      break;
    }
  }
  const typeTokens = tokens.slice(1, constraintIndex);
  const constraintTokens = tokens.slice(constraintIndex);
  const constraints = [];
  const constraintText = constraintTokens.map(token => keyword(token) || token.raw).join(" ");
  if (/\bPRIMARY\s+KEY\b/u.test(constraintText)) constraints.push("PK");
  if (/\bNOT\s+NULL\b/u.test(constraintText)) constraints.push("NOT NULL");
  if (/\bUNIQUE\b/u.test(constraintText)) constraints.push("UNIQUE");
  const defaultIndex = constraintTokens.findIndex(token => keyword(token) === "DEFAULT");
  if (defaultIndex >= 0 && constraintTokens[defaultIndex + 1]) {
    constraints.push(`DEFAULT ${constraintTokens[defaultIndex + 1].raw}`);
  }

  return {
    name: nameToken.value,
    type: sourceSlice(source, typeTokens) || "—",
    constraints,
  };
}

function parseInsert(source, tokens) {
  const intoIndex = tokens.findIndex(token => keyword(token) === "INTO");
  if (intoIndex < 0) return null;
  const table = readQualifiedName(tokens, intoIndex + 1);
  if (!table) return null;

  let cursor = table.nextIndex;
  let explicitColumns = [];
  if (tokens[cursor]?.raw === "(") {
    const close = matchingParenthesis(tokens, cursor);
    if (close < 0) return null;
    explicitColumns = splitTopLevel(tokens.slice(cursor + 1, close), ",")
      .map(group => sourceSlice(source, group))
      .filter(Boolean);
    cursor = close + 1;
  }

  const valuesIndex = tokens.findIndex((token, index) => index >= cursor && keyword(token) === "VALUES");
  if (valuesIndex < 0) return null;
  const rows = [];
  cursor = valuesIndex + 1;
  while (cursor < tokens.length) {
    if (tokens[cursor].raw !== "(") {
      cursor += 1;
      continue;
    }
    const close = matchingParenthesis(tokens, cursor);
    if (close < 0) break;
    rows.push(splitTopLevel(tokens.slice(cursor + 1, close), ",").map(group => sourceSlice(source, group)));
    cursor = close + 1;
  }
  if (!rows.length) return null;

  return basePreview("insert", table, tokens, { explicitColumns, rows });
}

function parseDelete(source, tokens) {
  const fromIndex = tokens.findIndex(token => keyword(token) === "FROM");
  if (fromIndex < 0) return null;
  const table = readQualifiedName(tokens, fromIndex + 1);
  if (!table) return null;
  const whereIndex = tokens.findIndex((token, index) => index >= table.nextIndex && keyword(token) === "WHERE");
  const condition = whereIndex >= 0 ? sourceSlice(source, tokens.slice(whereIndex + 1)) : "";
  return basePreview("delete", table, tokens, { condition, dangerous: whereIndex < 0 });
}

function parseUpdate(source, tokens) {
  let tableIndex = 1;
  while (["OR", "ROLLBACK", "ABORT", "REPLACE", "FAIL", "IGNORE", "LOW_PRIORITY"].includes(keyword(tokens[tableIndex]))) {
    tableIndex += 1;
  }
  const table = readQualifiedName(tokens, tableIndex);
  if (!table) return null;
  const setIndex = tokens.findIndex((token, index) => index >= table.nextIndex && keyword(token) === "SET");
  if (setIndex < 0) return null;
  const whereIndex = tokens.findIndex((token, index) => index > setIndex && keyword(token) === "WHERE");
  const assignmentEnd = whereIndex >= 0 ? whereIndex : tokens.length;
  const assignments = splitTopLevel(tokens.slice(setIndex + 1, assignmentEnd), ",")
    .map(group => parseAssignment(source, group))
    .filter(Boolean);
  if (!assignments.length) return null;
  const condition = whereIndex >= 0 ? sourceSlice(source, tokens.slice(whereIndex + 1)) : "";
  return basePreview("update", table, tokens, {
    assignments,
    condition,
    dangerous: whereIndex < 0,
  });
}

function parseAssignment(source, tokens) {
  let depth = 0;
  const equalsIndex = tokens.findIndex(token => {
    if (token.raw === "(") depth += 1;
    if (token.raw === ")") depth -= 1;
    return depth === 0 && token.raw === "=";
  });
  if (equalsIndex <= 0 || equalsIndex >= tokens.length - 1) return null;
  return {
    column: sourceSlice(source, tokens.slice(0, equalsIndex)),
    value: sourceSlice(source, tokens.slice(equalsIndex + 1)),
  };
}

function basePreview(kind, table, tokens, details) {
  return {
    kind,
    tableName: table.displayName,
    lookupName: table.lookupName,
    tableRange: { start: table.start, end: table.end },
    statementRange: { start: tokens[0].start, end: tokens.at(-1).end },
    ...details,
  };
}

function enrichWithSchema(preview, schemas) {
  if (preview.kind === "create") return preview;
  const schema = schemas.get(normalizeTableName(preview.lookupName))
    || schemas.get(normalizeTableName(lastTableNamePart(preview.lookupName)))
    || [];

  if (preview.kind === "insert") {
    const names = preview.explicitColumns.length
      ? preview.explicitColumns
      : schema.slice(0, preview.rows[0]?.length || 0).map(column => column.name);
    const columns = names.map((name, index) => {
      const schemaColumn = schema.find(column => normalizeIdentifier(column.name) === normalizeIdentifier(name));
      return schemaColumn || { name: name || `#${index + 1}`, type: "", constraints: [] };
    });
    return { ...preview, columns };
  }

  if (preview.kind === "update") {
    const assignmentNames = preview.assignments.map(item => item.column);
    const columns = schema.length
      ? schema
      : assignmentNames.map(name => ({ name, type: "", constraints: [] }));
    return { ...preview, columns };
  }

  return { ...preview, columns: schema };
}

function readQualifiedName(tokens, startIndex) {
  const first = tokens[startIndex];
  if (!isNameToken(first)) return null;
  const parts = [first];
  let index = startIndex + 1;
  while (tokens[index]?.raw === "." && isNameToken(tokens[index + 1])) {
    parts.push(tokens[index], tokens[index + 1]);
    index += 2;
  }
  return {
    displayName: parts.map(token => token.raw).join(""),
    lookupName: parts.filter(token => token.raw !== ".").map(token => token.value).join("."),
    start: first.start,
    end: parts.at(-1).end,
    nextIndex: index,
  };
}

function isNameToken(token) {
  return token?.type === "word" || token?.type === "identifier";
}

function matchingParenthesis(tokens, openIndex) {
  let depth = 0;
  for (let index = openIndex; index < tokens.length; index += 1) {
    if (tokens[index].raw === "(") depth += 1;
    if (tokens[index].raw === ")") depth -= 1;
    if (depth === 0) return index;
  }
  return -1;
}

function splitTopLevel(tokens, separator) {
  const groups = [];
  let depth = 0;
  let start = 0;
  tokens.forEach((token, index) => {
    if (token.raw === "(") depth += 1;
    if (token.raw === ")") depth -= 1;
    if (depth === 0 && token.raw === separator) {
      if (index > start) groups.push(tokens.slice(start, index));
      start = index + 1;
    }
  });
  if (start < tokens.length) groups.push(tokens.slice(start));
  return groups;
}

function sourceSlice(source, tokens) {
  if (!tokens.length) return "";
  return source.slice(tokens[0].start, tokens.at(-1).end).trim();
}

function keyword(token) {
  return token?.type === "word" ? token.value.toUpperCase() : "";
}

function normalizeTableName(name) {
  return String(name || "").toLocaleLowerCase();
}

function normalizeIdentifier(name) {
  return String(name || "")
    .replace(/^[`"\[]|[`"\]]$/gu, "")
    .toLocaleLowerCase();
}

function lastTableNamePart(name) {
  return String(name || "").split(".").at(-1) || "";
}
