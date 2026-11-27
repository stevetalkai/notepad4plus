export function htmlPreviewCommands(native) {
  return {
    openHTMLPreview: request => native('open_html_preview', { request }),
    updateHTMLPreview: request => native('update_html_preview', { request }),
    closeHTMLPreview: request => native('close_html_preview', { request }),
  };
}
