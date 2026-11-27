// Fixed main ExportDocumentKind and prepareDocumentForExport
// (EditorViewModel.swift 1238-1293, 6131-6189). Character counts are UTF-16
// code units, which is what a JavaScript string length already measures.
import { documentPreviewKind } from '../preview/previewTarget.js';

export const LARGE_DOCUMENT_WARNING_LENGTH = 2 * 1024 * 1024;
const RENDERED_MAX_LENGTH = 10 * 1024 * 1024;
export const HTML_MAX_LENGTH = 20 * 1024 * 1024;

export const EXPORT_KINDS = Object.freeze({
  html: { format: 'app.export_format_html', max: HTML_MAX_LENGTH },
  pdf: { format: 'app.export_format_pdf', max: RENDERED_MAX_LENGTH, confirmLarge: true },
  longImage: { format: 'app.export_format_long_image', max: RENDERED_MAX_LENGTH, confirmLarge: true },
});

const formatted = (value, locale) => new Intl.NumberFormat(locale).format(value);

// { failure: { key, params } } stops the export, { confirm } asks first, {} continues.
// `kind` names one of EXPORT_KINDS or is an extension's own { format, max, confirmLarge }.
export function exportPreparation(entry, kind, text, locale, translate) {
  if (entry.metadata.readOnlyInEditor || documentPreviewKind(entry) === 'image') {
    return { failure: { key: 'app.export_unsupported_current_file_type', params: {} } };
  }
  const { format, max, confirmLarge } = typeof kind === 'string' ? EXPORT_KINDS[kind] : kind;
  const count = text.length;
  if (count > max) {
    return { failure: { key: 'app.export_document_too_large_placeholder',
      params: { format: translate(format), count: formatted(count, locale), limit: formatted(max, locale) } } };
  }
  if (!confirmLarge || count <= LARGE_DOCUMENT_WARNING_LENGTH) return {};
  return { confirm: {
    title: translate('app.export_large_document_confirm_title'),
    message: translate('app.export_large_document_confirm_message',
      { format: translate(format), count: formatted(count, locale), name: entry.metadata.name }),
    approveLabel: translate('app.export_continue'),
  } };
}
