// Fixed main DocumentPreviewCatalog: these images preview; the binary ones
// (all but SVG) open view-only with the editor hidden.
const IMAGE_EXTENSIONS = new Set(['svg', 'png', 'jpg', 'jpeg', 'gif', 'webp']);
const extension = name => (/\.([^.\\/]+)$/u.exec(String(name ?? ''))?.[1] ?? '').toLowerCase();

export const isImagePreviewEntry = entry => !!entry?.buffer && !entry.buffer.isDisposed?.() && IMAGE_EXTENSIONS.has(extension(entry.metadata?.name));
export const isViewOnlyImageEntry = entry => isImagePreviewEntry(entry) && !!entry.metadata?.readOnlyInEditor;

/** Native document images: Windows uses the http://<scheme>.localhost form. */
export function documentImageURL(documentId, version, userAgent = globalThis.navigator?.userAgent ?? '') {
  const base = /Windows/u.test(userAgent) ? 'http://document-image.localhost' : 'document-image://localhost';
  return `${base}/${encodeURIComponent(documentId)}?v=${encodeURIComponent(version ?? '')}`;
}
