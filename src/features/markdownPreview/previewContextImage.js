// Source behavior: fixed main WebApp/src/markdown/previewContextMenu.js.
// Canvas failure keeps browser security intact and falls back to native bytes.
export const MAX_PREVIEW_IMAGE_PIXELS = 40_000_000;
const MAX_ENCODED_IMAGE_LENGTH = Math.ceil(20 * 1024 * 1024 * 4 / 3) + 1024;

export const previewImageURL = image => image.currentSrc || image.src || '';
export function previewImageLoaded(image) {
  return !!image?.complete && Number.isFinite(image.naturalWidth) && image.naturalWidth > 0
    && Number.isFinite(image.naturalHeight) && image.naturalHeight > 0;
}
export function exportPreviewContextImage({ image, url, preview }, document = preview?.ownerDocument) {
  if (!image || !preview?.isConnected || !preview.contains(image) || previewImageURL(image) !== url || !previewImageLoaded(image)) return null;
  const width = image.naturalWidth, height = image.naturalHeight;
  if (width * height > MAX_PREVIEW_IMAGE_PIXELS) return null;
  try {
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d'); if (!context) return null;
    context.drawImage(image, 0, 0);
    const png = canvas.toDataURL('image/png');
    return /^data:image\/png;base64,/u.test(png) && png.length <= MAX_ENCODED_IMAGE_LENGTH ? png : null;
  } catch { return null; }
}

export function previewImageReference(assets, url, document) {
  return assets?.imageSources?.find(item => {
    try { return new URL(item.url, document?.baseURI).href === new URL(url, document?.baseURI).href; } catch { return item.url === url; }
  }) ?? null;
}
