// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/markdown/exportHtml.js.
// Preserved from the original module; all production imports remain local.
import { renderMarkdownHtml, renderMermaidDiagrams } from "./renderer.js";

export async function buildMarkdownExportDocument({
  title = "Markdown Export",
  text = "",
  baseURL = "",
  includeBaseTag = false,
  watermarkText = "",
} = {}) {
  const body = await renderMarkdownExportBody(text, { baseURL });
  const baseTag = includeBaseTag && baseURL ? `\n    <base href="${escapeHtmlAttribute(baseURL)}">` : "";
  const normalizedWatermarkText = typeof watermarkText === "string" ? watermarkText.trim() : "";
  const watermark = normalizedWatermarkText
    ? `\n      <div class="markdown-export-watermark" aria-hidden="true" style="--markdown-export-watermark-image: url('${escapeHtmlAttribute(buildWatermarkDataURL(normalizedWatermarkText))}');"></div>`
    : "";
  const mainClass = normalizedWatermarkText
    ? "markdown-export markdown-export-has-watermark"
    : "markdown-export";

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">${baseTag}
    <title>${escapeHtml(title)}</title>
    <style>
${markdownExportCSS()}
    </style>
  </head>
  <body>
    <main class="${mainClass}">
${body}${watermark}
    </main>
  </body>
</html>`;
}

export function markdownExportCSS() {
  return `      :root {
        color-scheme: light;
        --text: #1f2937;
        --muted: #6b7280;
        --border: #d8dee8;
        --code-bg: #f6f8fa;
        --link: #2563eb;
      }
      body {
        margin: 0;
        background: #fff;
        color: var(--text);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        font-size: 15px;
        line-height: 1.72;
      }
      .markdown-export {
        max-width: 860px;
        margin: 0 auto;
        padding: 42px 54px 64px;
      }
      h1, h2, h3, h4, h5, h6 {
        line-height: 1.3;
        margin: 1.35em 0 0.5em;
      }
      h1 { font-size: 2em; border-bottom: 1px solid var(--border); padding-bottom: 0.25em; }
      h2 { font-size: 1.55em; border-bottom: 1px solid var(--border); padding-bottom: 0.2em; }
      a { color: var(--link); }
      img { max-width: 100%; height: auto; }
      blockquote {
        margin: 1em 0;
        padding-left: 1em;
        border-left: 4px solid var(--border);
        color: var(--muted);
      }
      table {
        border-collapse: collapse;
        width: 100%;
        margin: 1.1em 0;
      }
      th, td {
        border: 1px solid var(--border);
        padding: 7px 10px;
        text-align: left;
      }
      th { background: #f8fafc; }
      code {
        font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
        font-size: 0.9em;
        background: var(--code-bg);
        border-radius: 4px;
        padding: 0.12em 0.35em;
      }
      pre {
        overflow-x: auto;
        padding: 14px 16px;
        border: 1px solid var(--border);
        border-radius: 7px;
        background: var(--code-bg);
      }
      pre code {
        padding: 0;
        background: transparent;
      }
      .markdown-heading-anchor {
        margin-left: 0.35em;
        color: var(--muted);
        text-decoration: none;
        opacity: 0;
        transition: opacity 120ms ease;
      }
      h1:hover .markdown-heading-anchor,
      h2:hover .markdown-heading-anchor,
      h3:hover .markdown-heading-anchor,
      h4:hover .markdown-heading-anchor,
      h5:hover .markdown-heading-anchor,
      h6:hover .markdown-heading-anchor,
      .markdown-heading-anchor:hover,
      .markdown-heading-anchor:focus-visible {
        opacity: 0.55;
      }
      .katex-display {
        overflow-x: auto;
        overflow-y: hidden;
      }
      .markdown-mermaid {
        display: flex;
        justify-content: center;
        margin: 1.15em 0;
        overflow-x: auto;
      }
      .markdown-mermaid svg {
        max-width: 100%;
        height: auto;
      }
      .markdown-render-error {
        justify-content: flex-start;
        padding: 10px 12px;
        border: 1px solid rgba(220, 38, 38, 0.22);
        border-radius: 8px;
        background: rgba(220, 38, 38, 0.08);
        color: #b91c1c;
        font-size: 12px;
      }
      .markdown-export.markdown-export-has-watermark {
        padding-bottom: 112px;
      }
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
      @media print {
        body { font-size: 12pt; }
        .markdown-export { padding: 0; max-width: none; }
        .markdown-export-watermark { display: none; }
        pre, blockquote, table, .markdown-mermaid { break-inside: avoid; }
      }`;
}

function buildWatermarkDataURL(text) {
  const escapedText = escapeSvgText(text);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="280" height="180" viewBox="0 0 280 180"><text x="140" y="96" text-anchor="middle" dominant-baseline="middle" transform="rotate(-28 140 90)" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="18" font-weight="700" fill="#1f2937" fill-opacity="0.16">${escapedText}</text></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function escapeSvgText(value) {
  return escapeHtml(value).replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

async function renderMarkdownExportBody(text, options = {}) {
  const html = await renderMarkdownHtml(text, options);
  if (!shouldRenderMermaidForExport(html)) {
    return html;
  }

  const container = document.createElement("main");
  container.className = "markdown-export";
  container.setAttribute("aria-hidden", "true");
  container.style.position = "fixed";
  container.style.left = "-10000px";
  container.style.top = "0";
  container.style.width = "860px";
  container.style.maxWidth = "860px";
  container.style.pointerEvents = "none";
  container.style.zIndex = "-1";
  container.innerHTML = html;

  document.body.appendChild(container);
  try {
    await renderMermaidDiagrams(container);
    return container.innerHTML;
  } finally {
    container.remove();
  }
}

function shouldRenderMermaidForExport(html) {
  return html.includes("language-mermaid")
    && typeof document !== "undefined"
    && typeof window !== "undefined"
    && document.body
    && typeof document.createElement === "function";
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtmlAttribute(value) {
  return escapeHtml(value).replace(/"/g, "&quot;");
}
