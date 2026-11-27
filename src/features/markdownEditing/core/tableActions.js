// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/markdown/actions.js.
// Original bounded table dimensions, cell escaping, resizing and alignment formatting.
import { insertMarkdownBlock } from "./blockInsertion.js";

const MIN_TABLE_DATA_ROWS = 1;
const MAX_TABLE_DATA_ROWS = 20;
const MIN_TABLE_COLUMNS = 1;
const MAX_TABLE_COLUMNS = 10;

export function markdownTableDimensionsForBlock(source, block) {
  const lines = String(source || "").split(/\r?\n/u);
  const rows = tableRowsForBlock(lines, block);
  if (!rows) {
    return null;
  }
  const dimensions = markdownTableDimensionsFromRows(rows);
  const alignments = tableAlignmentsFromRows(rows, dimensions.columns);

  return {
    ...dimensions,
    cells: normalizeTableContentRows([rows[0], ...rows.slice(2)], dimensions.rows, dimensions.columns),
    alignments: normalizeTableDialogAlignments(alignments, dimensions.columns),
  };
}

export function insertMarkdownTable(lines, block, options = {}) {
  if (hasRequestedTableSize(options)) {
    const dataRows = normalizeTableDimension(
      options.tableRows,
      MIN_TABLE_DATA_ROWS,
      MAX_TABLE_DATA_ROWS,
      MIN_TABLE_DATA_ROWS
    );
    const columns = normalizeTableDimension(
      options.tableColumns,
      MIN_TABLE_COLUMNS,
      MAX_TABLE_COLUMNS,
      2
    );
    return insertMarkdownBlock(
      lines,
      block,
      options,
      buildMarkdownTableLines(
        dataRows,
        columns,
        normalizeTableCellsOption(options.tableCells),
        normalizeTableAlignmentsOption(options.tableAlignments, columns)
      )
    );
  }

  return insertMarkdownBlock(lines, block, options, [
    "| Column 1 | Column 2 |",
    "| --- | --- |",
    "| Cell | Cell |",
  ]);
}

export function resizeMarkdownTable(lines, block, options = {}) {
  const start = block.startLine - 1;
  const tableRows = tableRowsForBlock(lines, block);
  if (!tableRows) {
    return false;
  }

  const currentDimensions = markdownTableDimensionsFromRows(tableRows);
  const existingCells = [tableRows[0], ...tableRows.slice(2)];
  const existingAlignments = tableAlignmentsFromRows(tableRows, currentDimensions.columns);
  const dataRows = normalizeTableDimension(
    options.tableRows,
    MIN_TABLE_DATA_ROWS,
    MAX_TABLE_DATA_ROWS,
    currentDimensions.rows
  );
  const columns = normalizeTableDimension(
    options.tableColumns,
    MIN_TABLE_COLUMNS,
    MAX_TABLE_COLUMNS,
    currentDimensions.columns
  );

  lines.splice(
    start,
    tableRows.length,
    ...buildMarkdownTableLines(
      dataRows,
      columns,
      normalizeTableCellsOption(options.tableCells) || existingCells,
      options.tableAlignments !== undefined
        ? normalizeTableAlignmentsOption(options.tableAlignments, columns)
        : resizeTableAlignments(existingAlignments, columns)
    )
  );
  return true;
}

export function formatMarkdownTable(lines, block) {
  const start = block.startLine - 1;
  const end = block.endLine - 1;
  const tableLines = lines.slice(start, end + 1);
  if (tableLines.length < 2 || !tableLines.every((line) => line.includes("|"))) {
    return false;
  }

  const rows = tableLines.map(parseTableRow);
  const columnCount = Math.max(...rows.map((row) => row.length));
  if (columnCount === 0) {
    return false;
  }
  const alignments = tableAlignmentsFromRows(rows, columnCount);

  const normalizedRows = rows.map((row) => {
    const copy = [...row];
    while (copy.length < columnCount) copy.push("");
    return copy;
  });
  const formattedRows = normalizedRows.map((row, rowIndex) => (
    rowIndex === 1 ? row : row.map(formatMarkdownTableCell)
  ));
  const widths = Array.from({ length: columnCount }, (_, column) => (
    Math.max(
      3,
      tableSeparatorMinWidth(alignments?.[column]),
      ...formattedRows
        .filter((_, rowIndex) => rowIndex !== 1)
        .map((row) => row[column].length)
    )
  ));

  const formatted = normalizedRows.map((row, rowIndex) => {
    if (rowIndex === 1) {
      return formatMarkdownTableLine(
        widths.map((width, column) => formatTableSeparatorCell(alignments?.[column], width))
      );
    }
    return `| ${formattedRows[rowIndex].map((cell, column) => cell.padEnd(widths[column], " ")).join(" | ")} |`;
  });

  lines.splice(start, tableLines.length, ...formatted);
  return true;
}

function parseTableRow(line) {
  const trimmed = String(line || "").trim();
  const inner = trimmed.replace(/^\|/u, "").replace(/\|$/u, "");
  const cells = [];
  let current = "";
  for (let index = 0; index < inner.length; index += 1) {
    const char = inner[index];
    if (char === "\\" && inner[index + 1] === "|") {
      current += "|";
      index += 1;
    } else if (char === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current.trim());
  return cells;
}

function tableRowsForBlock(lines, block) {
  if (!Array.isArray(lines) || !block || !Number.isInteger(block.startLine) || !Number.isInteger(block.endLine)) {
    return null;
  }

  const start = block.startLine - 1;
  const end = block.endLine - 1;
  const tableLines = lines.slice(start, end + 1);
  if (tableLines.length < 2 || !tableLines.every((line) => line.includes("|"))) {
    return null;
  }

  const rows = tableLines.map(parseTableRow);
  const columnCount = Math.max(0, ...rows.map((row) => row.length));
  return columnCount > 0 ? rows : null;
}

function markdownTableDimensionsFromRows(rows) {
  return {
    rows: Math.max(MIN_TABLE_DATA_ROWS, rows.length - 2),
    columns: Math.max(MIN_TABLE_COLUMNS, ...rows.map((row) => row.length)),
  };
}

function tableAlignmentsFromRows(rows, columnCount) {
  const separator = Array.isArray(rows?.[1]) ? rows[1] : [];
  const alignments = Array.from({ length: columnCount }, (_, column) => (
    parseTableAlignment(separator[column])
  ));
  return alignments.some(Boolean) ? alignments : null;
}

function parseTableAlignment(cell) {
  const value = String(cell ?? "").trim();
  if (!value) {
    return null;
  }
  const hasLeadingColon = value.startsWith(":");
  const hasTrailingColon = value.endsWith(":");
  if (hasLeadingColon && hasTrailingColon) {
    return "center";
  }
  if (hasTrailingColon) {
    return "right";
  }
  if (hasLeadingColon) {
    return "left";
  }
  return null;
}

function hasRequestedTableSize(options = {}) {
  return options.tableRows !== undefined || options.tableColumns !== undefined;
}

function normalizeTableDimension(value, min, max, fallback) {
  const number = Number(value);
  const rounded = Number.isFinite(number) ? Math.round(number) : fallback;
  return Math.max(min, Math.min(max, rounded));
}

function buildMarkdownTableLines(dataRowCount, columnCount, contentRows = [], alignments = null) {
  const normalizedRows = normalizeTableContentRows(contentRows, dataRowCount, columnCount);
  const header = resizeTableCells(normalizedRows[0], columnCount, (index) => `Column ${index + 1}`);
  const separator = Array.from({ length: columnCount }, (_, column) => (
    formatTableSeparatorCell(alignments?.[column])
  ));
  const dataRows = normalizedRows.slice(1);
  const lines = [
    formatMarkdownTableLine(header),
    formatMarkdownTableLine(separator),
  ];

  for (let rowIndex = 0; rowIndex < dataRowCount; rowIndex += 1) {
    lines.push(formatMarkdownTableLine(
      resizeTableCells(dataRows[rowIndex], columnCount, () => "")
    ));
  }
  return lines;
}

function normalizeTableAlignmentsOption(alignments, columnCount) {
  if (!Array.isArray(alignments)) {
    return null;
  }
  return resizeTableAlignments(alignments.map(normalizeTableAlignment), columnCount);
}

function normalizeTableDialogAlignments(alignments, columnCount) {
  return resizeTableAlignments(alignments, columnCount).map((alignment) => alignment || "left");
}

function resizeTableAlignments(alignments, columnCount) {
  const resized = Array.isArray(alignments) ? alignments.slice(0, columnCount) : [];
  while (resized.length < columnCount) {
    resized.push(null);
  }
  return resized;
}

function normalizeTableAlignment(alignment) {
  return ["left", "center", "right"].includes(alignment) ? alignment : null;
}

function formatTableSeparatorCell(alignment, width = 3) {
  const normalizedWidth = Math.max(3, Number.isFinite(width) ? Math.round(width) : 3);
  switch (normalizeTableAlignment(alignment)) {
    case "left":
      return `:${"-".repeat(Math.max(3, normalizedWidth - 1))}`;
    case "center":
      return `:${"-".repeat(Math.max(3, normalizedWidth - 2))}:`;
    case "right":
      return `${"-".repeat(Math.max(3, normalizedWidth - 1))}:`;
    default:
      return "-".repeat(normalizedWidth);
  }
}

function tableSeparatorMinWidth(alignment) {
  switch (normalizeTableAlignment(alignment)) {
    case "center":
      return 5;
    case "left":
    case "right":
      return 4;
    default:
      return 3;
  }
}

function normalizeTableCellsOption(cells) {
  if (!Array.isArray(cells)) {
    return null;
  }
  return cells.map((row) => (Array.isArray(row) ? row : []));
}

function normalizeTableContentRows(rows, dataRowCount, columnCount) {
  const contentRows = Array.isArray(rows) ? rows : [];
  const normalized = [
    resizeTableCells(contentRows[0], columnCount, (index) => `Column ${index + 1}`),
  ];

  for (let rowIndex = 0; rowIndex < dataRowCount; rowIndex += 1) {
    normalized.push(resizeTableCells(contentRows[rowIndex + 1], columnCount, () => ""));
  }
  return normalized;
}

function resizeTableCells(cells = [], columnCount, fallbackCell) {
  const resized = Array.isArray(cells) ? cells.slice(0, columnCount) : [];
  while (resized.length < columnCount) {
    resized.push(fallbackCell(resized.length));
  }
  return resized;
}

function formatMarkdownTableLine(cells) {
  return `| ${cells.map(formatMarkdownTableCell).join(" | ")} |`;
}

function formatMarkdownTableCell(cell) {
  return String(cell ?? "")
    .replace(/\r\n|\r|\n/gu, " ")
    .replace(/\|/gu, "\\|")
    .trim();
}
