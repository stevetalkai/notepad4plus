// Source: fixed main Sources/Core/Markdown/MarkdownImageHosting.swift.
const IMAGE_EXTENSIONS = new Set(['apng', 'avif', 'bmp', 'gif', 'heic', 'heif', 'ico', 'jpg', 'jpeg', 'png', 'svg', 'tif', 'tiff', 'webp']);

export function isRemoteHTTPURL(text) {
  try {
    const url = new URL(text);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !!url.hostname;
  } catch { return false; }
}

function firstMarkdownImage(text) {
  const match = /!\[([^\]]*)\]\(\s*(<([^>]+)>|([^\s)]+))/u.exec(text);
  if (!match) return null;
  const url = match[3] ?? match[4];
  return url && isRemoteHTTPURL(url) ? { altText: match[1] ?? 'image', url } : null;
}

function hasImageExtension(text) {
  try {
    const path = new URL(text).pathname, dot = path.lastIndexOf('.');
    return dot >= 0 && IMAGE_EXTENSIONS.has(path.slice(dot + 1).toLowerCase());
  } catch { return false; }
}

export function extractHostedImageURL(text) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return null;
  if (/!\[[^\]]*\]\(/u.test(trimmed)) return firstMarkdownImage(trimmed)?.url ?? null;
  return !/\s/u.test(trimmed) && isRemoteHTTPURL(trimmed) && hasImageExtension(trimmed) ? trimmed : null;
}

export function markdownImage(altText, hostedURL) {
  return `![${String(altText).replaceAll(']', '\\]')}](${hostedURL})`;
}

export function insertableMarkdownImage(text, defaultAltText = 'image') {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return null;
  const image = firstMarkdownImage(trimmed);
  if (image) return markdownImage(image.altText, image.url);
  const url = extractHostedImageURL(trimmed);
  if (!url) return null;
  return markdownImage(defaultAltText.trim() || 'image', url);
}

function urlLiteral(url) {
  const trimmed = url.trim();
  if (trimmed.startsWith('<') && trimmed.endsWith('>')) return trimmed;
  return /[\s()]/u.test(trimmed) ? `<${trimmed.replaceAll('>', '%3E')}>` : trimmed;
}

/** Replaces only the first inline image whose destination equals `currentURL`. */
export function replacingFirstImageURL(markdown, currentURL, replacementURL) {
  const current = String(currentURL ?? '').trim(), replacement = String(replacementURL ?? '').trim();
  if (!current || !replacement) return null;
  const pattern = /!\[[^\]]*\]\(\s*(<[^>]+>|[^\s)]+)([^)]*)\)/gu;
  for (const match of markdown.matchAll(pattern)) {
    const destination = match[1];
    const reference = destination.startsWith('<') && destination.endsWith('>') ? destination.slice(1, -1) : destination;
    if (reference !== current) continue;
    const start = match.index + match[0].indexOf(destination, match[0].indexOf('('));
    return markdown.slice(0, start) + urlLiteral(replacement) + markdown.slice(start + destination.length);
  }
  return null;
}
