import { EDITOR_DEFAULTS } from '../layout/appearancePreferences.js';

export function editorTypographyOptions(input = {}) {
  const preferences = { ...EDITOR_DEFAULTS, ...input };
  return { fontSize: preferences.fontSize, lineHeight: preferences.lineHeightMultiplier || 0,
    fontFamily: preferences.fontFamily || '"SF Mono", Menlo, Consolas, "Liberation Mono", monospace' };
}

export function editorPreferenceOptions(input = {}) {
  const preferences = { ...EDITOR_DEFAULTS, ...input };
  return {
    ...editorTypographyOptions(preferences),
    lineNumbers: preferences.lineNumbers ? 'on' : 'off',
    renderWhitespace: preferences.renderWhitespace,
    rulers: preferences.showRulers ? preferences.rulers.map((column) => ({ column })) : [],
    autoClosingBrackets: preferences.autoClosingBrackets ? 'always' : 'never',
    autoClosingQuotes: preferences.autoClosingBrackets ? 'always' : 'never',
    guides: { indentation: preferences.indentGuides, bracketPairs: preferences.indentGuides },
    cursorBlinking: preferences.cursorBlinking,
    scrollBeyondLastLine: preferences.scrollBeyondLastLine,
    fontLigatures: preferences.fontLigatures,
  };
}
