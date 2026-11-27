// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/markdown/actions.js.
// Original blank-line-aware insertion shared by fences, dividers and tables.
export function insertMarkdownCodeBlock(lines, block, options = {}) {
  const language = String(options.codeLanguage || "").trim() || "plaintext";
  return insertMarkdownBlock(lines, block, options, [
    `\`\`\`${language}`,
    "",
    "```",
  ]);
}

export function insertThematicBreak(lines, block, options = {}) {
  return insertMarkdownBlock(lines, block, options, ["---"]);
}

export function insertMarkdownBlock(lines, block, options = {}, contentLines = []) {
  const cursorLine = Number.isInteger(options.cursorLine) ? options.cursorLine : block.endLine;
  const index = Math.max(0, Math.min(lines.length - 1, cursorLine - 1));

  if ((lines[index] || "").trim() === "") {
    const insertLines = [
      ...(index > 0 && lines[index - 1]?.trim() ? [""] : []),
      ...contentLines,
      ...(index < lines.length - 1 && lines[index + 1]?.trim() ? [""] : []),
    ];
    lines.splice(index, 1, ...insertLines);
  } else {
    lines.splice(index + 1, 0, "", ...contentLines);
  }
  return true;
}
