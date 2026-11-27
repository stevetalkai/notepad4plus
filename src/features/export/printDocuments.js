// Pages for paginated output. Fixed main printed and exported plain text with
// AppKit (PrintService, PlainTextPDFExporter); here the web engine paginates
// the same layout: margins in points, monospaced text, no rendering.
const escaped = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const monospace = 'ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", "DejaVu Sans Mono", monospace';

// PlainTextPDFExporter: 36 pt top and bottom, 48 pt sides. The Markdown page
// keeps the export stylesheet's print rules inside similar margins.
export const PLAIN_PDF_MARGINS = Object.freeze({ top: 36, right: 48, bottom: 36, left: 48 });
export const MARKDOWN_PDF_MARGINS = Object.freeze({ top: 36, right: 42, bottom: 36, left: 42 });

// PlainTextPDFExporter: monospaced 11 pt, no title line, wrapped to the page.
export function buildPlainPdfDocument({ title, text }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${escaped(title)}</title>
<style>
html, body { margin: 0; background: #fff; color: #000; }
pre { margin: 0; font: 11pt ${monospace}; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
</head>
<body><pre>${escaped(text)}</pre></body>
</html>`;
}

// PrintService: the file name as a 15 pt semibold title, 14 pt below it the
// source text in 11.5 pt monospace with 3 pt extra line spacing, wrapped by
// character, 36 pt margins on every side.
export function buildPrintDocument({ title, text }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${escaped(title)}</title>
<style>
@page { margin: 36pt; }
html, body { margin: 0; background: #fff; color: #000; }
h1 { margin: 0 0 14pt; font: 600 15pt -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
pre { margin: 0; font: 11.5pt ${monospace}; line-height: calc(1.2em + 3pt); white-space: pre-wrap; word-break: break-all; }
</style>
</head>
<body><h1>${escaped(title)}</h1><pre>${escaped(text)}</pre></body>
</html>`;
}

// PDFExportWatermark: "notePad++++ Free" in 10 pt gray (white 0.45, alpha 0.65)
// centered at the bottom of every page. Fixed elements repeat on each printed
// page, so the text stays selectable like the original annotation.
export function withPdfWatermark(html, text) {
  const mark = String(text ?? '').trim();
  if (!mark) return html;
  const footer = `<style>
.notepad-pdf-watermark { display: none; }
@media print {
  .notepad-pdf-watermark { display: block; position: fixed; left: 0; right: 0; bottom: 0; height: 18pt; line-height: 18pt;
    text-align: center; font: 10pt -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: rgba(115, 115, 115, 0.65);
    background: transparent; pointer-events: none; }
}
</style>
<div class="notepad-pdf-watermark" aria-hidden="true">${escaped(mark)}</div>
`;
  const at = html.lastIndexOf('</body>');
  return at < 0 ? html + footer : html.slice(0, at) + footer + html.slice(at);
}
