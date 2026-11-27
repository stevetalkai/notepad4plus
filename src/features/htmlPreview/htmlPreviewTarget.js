// Fixed main DocumentPreviewCatalog: HTML preview follows the document language.
export function isHTMLPreviewEntry(entry) {
  const model = entry?.buffer;
  if (!model || model.isDisposed?.()) return false;
  return (model.requestedLanguage ?? model.getLanguageId?.()) === 'html';
}
