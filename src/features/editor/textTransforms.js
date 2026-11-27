// Only leading indentation changes. Keep interior whitespace and every newline.
export function convertIndentation(text, tabSize, toTabs) {
  if (![2, 4, 6, 8].includes(tabSize)) throw { code: 'indentation' };
  return text.replace(/(^|\r\n|\r|\n)([ \t]*)/g, (_, newline, indent) => {
    if (toTabs) {
      const prefix = /^ */.exec(indent)[0];
      return newline + '\t'.repeat(Math.floor(prefix.length / tabSize))
        + prefix.slice(Math.floor(prefix.length / tabSize) * tabSize) + indent.slice(prefix.length);
    }
    const prefix = /^\t*/.exec(indent)[0];
    return newline + ' '.repeat(prefix.length * tabSize) + indent.slice(prefix.length);
  });
}
