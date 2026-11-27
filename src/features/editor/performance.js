export const LARGE_TEXT_LENGTH = 2 * 1024 * 1024;
export const LARGE_LINE_COUNT = 50000;

export function isLargeModel(model) {
  return !!model && !model.isDisposed() &&
    (model.streamed || Math.max(model.getValueLength(), model.getDocumentLength?.() ?? 0) > LARGE_TEXT_LENGTH
      || model.getLineCount() > LARGE_LINE_COUNT);
}

export function performanceOptions(large, preferences) {
  return {
    wordWrap: !large && preferences.wordWrap ? 'on' : 'off',
    wrappingStrategy: !large && preferences.wordWrap ? 'advanced' : 'simple',
    folding: !large, codeLens: !large, occurrencesHighlight: large ? 'off' : 'singleFile',
    selectionHighlight: false, stickyScroll: { enabled: !large && !!preferences.stickyScroll },
    bracketPairColorization: { enabled: !large && preferences.bracketPairColorization !== false },
    minimap: { enabled: !!preferences.minimap },
  };
}
