// Fixed main File menu export flows (EditorViewModel.swift 6191-6247,
// 6313-6754). The renderer turns the editor's current text into the export
// page; native commands choose the destination and write files.
import { desktop } from '../../platform/desktop.js';
import { contributions } from '../../extensions.js';
import { t } from '../../i18n/zh-Hans.js';
import { documentText } from '../documents/formatOperations.js';
import { isMarkdownPreviewEntry } from '../markdownPreview/markdownPreviewTarget.js';
import { buildPlainHTMLExportDocument } from './plainExportDocument.js';
import { exportPreparation } from './exportLimits.js';
import { exportFailureMessage } from './exportMessages.js';
import { confirmExportWatermark } from './exportWatermark.js';
import { buildPlainPdfDocument, buildPrintDocument, MARKDOWN_PDF_MARGINS, PLAIN_PDF_MARGINS, withPdfWatermark } from './printDocuments.js';
import { printPage } from './printFrame.js';

const KINDS = { 'export-html': 'html', 'export-pdf': 'pdf', 'export-long-image': 'longImage', print: 'print' };
const buildMarkdownExportDocument = async options => {
  const renderer = await import('../markdownPreview/core/exportHtml.js');
  return renderer.buildMarkdownExportDocument(options);
};

// Extensions add `exportActions: [{ id, run(entry, helpers) }]`, where helpers are
// { proceed(entry, kind, text), finish(result), fail(error, message?), markdownPage(entry, text), getLocale, show,
// notify, translate }. An error a run throws is reported with the app's export failure messages.
const extensionExport = id => contributions('exportActions').find(action => action.id === id);
export const isExportAction = id => Object.hasOwn(KINDS, id) || !!extensionExport(id);

export function createExportActions({ session, show, notify, getLocale, platform = desktop,
  buildMarkdown = buildMarkdownExportDocument, translate = t, print = printPage }) {
  const fail = (error, message = exportFailureMessage(error)) => notify('app.export_failed_placeholder', { detail: message }, 'error');
  const finish = result => {
    if (result?.declined) notify('app.operation_canceled', {}, 'warning');
    else if (result && !result.cancelled) {
      notify('app.exported_to_location_placeholder', { name: result.fileName, directory: result.directory });
    }
  };
  const proceed = async (entry, kind, text) => {
    const preparation = exportPreparation(entry, kind, text, getLocale(), translate);
    if (preparation.failure) {
      notify('app.export_failed_placeholder', { detail: translate(preparation.failure.key, preparation.failure.params) }, 'error');
      return false;
    }
    if (preparation.confirm && await show({ type: 'confirm', ...preparation.confirm }) !== 'ok') {
      notify('app.operation_canceled', {}, 'warning');
      return false;
    }
    return true;
  };
  const markdownPage = (entry, text, watermarkText = '') => buildMarkdown({ title: entry.metadata.name, text, watermarkText });

  const exportHTML = async entry => {
    const text = documentText(entry);
    if (!await proceed(entry, 'html', text)) return;
    const title = entry.metadata.name;
    const html = isMarkdownPreviewEntry(entry) ? await markdownPage(entry, text) : buildPlainHTMLExportDocument({ title, text });
    finish(await platform.exportHtml({ locale: getLocale(), title, html }));
  };

  const prepareDefaultBranding = async () => {
    const answer = await confirmExportWatermark({ show });
    return answer === 'continue' ? translate('app.export_watermark.text') : null;
  };
  // A wrapper can supply its own export branding or call the standard preparation.
  const prepareBranding = () => {
    const [prepare] = contributions('prepareExportBranding');
    return prepare ? prepare(prepareDefaultBranding) : prepareDefaultBranding();
  };

  const exportPDF = async entry => {
    const text = documentText(entry);
    if (!await proceed(entry, 'pdf', text)) return;
    const mark = await prepareBranding();
    if (mark === null) return;
    const title = entry.metadata.name;
    const markdown = isMarkdownPreviewEntry(entry);
    const page = markdown ? await markdownPage(entry, text) : buildPlainPdfDocument({ title, text });
    finish(await platform.exportPdf({ documentId: entry.metadata.id, locale: getLocale(), title,
      html: withPdfWatermark(page, mark), margins: markdown ? MARKDOWN_PDF_MARGINS : PLAIN_PDF_MARGINS }));
  };

  // The long image keeps the tiled watermark inside the page itself.
  const exportLongImage = async entry => {
    const text = documentText(entry);
    if (!await proceed(entry, 'longImage', text)) return;
    const mark = await prepareBranding();
    if (mark === null) return;
    const title = entry.metadata.name;
    const html = isMarkdownPreviewEntry(entry) ? await markdownPage(entry, text, mark)
      : buildPlainHTMLExportDocument({ title, text, watermarkText: mark });
    finish(await platform.exportLongImage({ documentId: entry.metadata.id, locale: getLocale(), title, html }));
  };

  // PrintService prints the source text of every document, Markdown included,
  // with no size limit or watermark.
  const printDocument = async entry => {
    await print(buildPrintDocument({ title: entry.metadata.name, text: documentText(entry) }));
  };

  const run = { html: exportHTML, pdf: exportPDF, longImage: exportLongImage, print: printDocument };
  const helpers = { proceed, finish, fail, markdownPage, getLocale, show, notify, translate };
  let running = false;
  return {
    async handle(id, documentId) {
      const kind = KINDS[id], extension = !kind && extensionExport(id);
      if (!kind && !extension) return false;
      const entry = session.entries.get(documentId);
      // One export at a time, like the single pending export slot in the original.
      if (!entry || running) return true;
      running = true;
      try { await (kind ? run[kind](entry) : extension.run(entry, helpers)); }
      catch (error) {
        if (kind === 'print') notify('app.print_failed_placeholder', { detail: exportFailureMessage(error) }, 'error');
        else fail(error);
      } finally { running = false; }
      return true;
    },
  };
}
