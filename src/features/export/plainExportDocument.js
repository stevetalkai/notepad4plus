// Fixed main EditorViewModel.buildHTMLExportDocument (6249-6311): the export
// page for documents that are not Markdown. Only & < > are escaped, and the
// watermark SVG keeps only unreserved characters unencoded, like the original.
const escaped = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const unreserved = /[A-Za-z0-9\-._~]/;
const percentEncoded = value => [...new TextEncoder().encode(value)]
  .map(byte => unreserved.test(String.fromCharCode(byte)) ? String.fromCharCode(byte)
    : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`).join('');

function watermarkDataURL(text) {
  const label = escaped(text).replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="280" height="180" viewBox="0 0 280 180"><text x="140" y="96" text-anchor="middle" dominant-baseline="middle" transform="rotate(-28 140 90)" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="18" font-weight="700" fill="#1f2937" fill-opacity="0.16">${label}</text></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${percentEncoded(svg)}`;
}

export function buildPlainHTMLExportDocument({ title, text, watermarkText = '' }) {
  const mark = watermarkText.trim();
  const watermark = mark
    ? `<div class="markdown-export-watermark" aria-hidden="true" style="--markdown-export-watermark-image: url('${escaped(watermarkDataURL(mark))}');"></div>`
    : '';
  const bodyClass = watermark ? ' class="markdown-export-has-watermark"' : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${escaped(title)}</title>
    <style>
        body { font-family: monospace; font-size: 14px; padding: 24px; max-width: 900px; margin: 0 auto; }
        body.markdown-export-has-watermark { padding-bottom: 96px; }
        pre { white-space: pre-wrap; word-break: break-word; }
        .markdown-export-watermark {
            position: fixed;
            inset: 0;
            z-index: 2147483647;
            background-image: var(--markdown-export-watermark-image);
            background-repeat: repeat;
            background-size: 280px 180px;
            opacity: 1;
            pointer-events: none;
            user-select: none;
            -webkit-user-select: none;
            mix-blend-mode: multiply;
        }
    </style>
</head>
<body${bodyClass}>
    <h2>${escaped(title)}</h2>
    <pre>${escaped(text)}</pre>
    ${watermark}
</body>
</html>`;
}
