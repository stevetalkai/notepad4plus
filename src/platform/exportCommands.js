export function exportCommands(native) {
  return {
    exportHtml: request => native('export_html', { request }),

    exportPdf: request => native('export_pdf', { request }),
    exportLongImage: request => native('export_long_image', { request }),

  };
}
