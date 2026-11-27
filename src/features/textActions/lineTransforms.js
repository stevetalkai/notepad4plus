// Line-based conversions. Each takes the lines of a block (without line endings) and returns new lines.

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export const sortLinesAscending = (lines) => [...lines].sort(collator.compare);
export const sortLinesDescending = (lines) => [...lines].sort((a, b) => collator.compare(b, a));
export const reverseLines = (lines) => [...lines].reverse();
export const removeEmptyLines = (lines) => lines.filter((line) => line.trim().length > 0);
export const trimTrailingWhitespace = (lines) => lines.map((line) => line.replace(/\s+$/u, ""));

export function removeDuplicateLines(lines) {
  const seen = new Set();
  return lines.filter((line) => {
    if (seen.has(line)) return false;
    seen.add(line);
    return true;
  });
}

// Joins non-empty lines into one, e.g. a column of IDs for a SQL `IN (...)` list.
export const joinLinesWithCommas = (lines) => [
  lines.map((line) => line.trim()).filter(Boolean).join(", ")
];
