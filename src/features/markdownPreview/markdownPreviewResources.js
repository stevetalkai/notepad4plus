import { getLocale } from '../../i18n/localeStore.js';

// Paths and file authorization remain native. Each render releases only its
// own opaque context, including results received after its view was closed.
export function markdownPreviewResources(platform) {
  return {
    prepare: ({ documentId, requestId, text }) => platform.prepareMarkdownPreviewAssets({ documentId, requestId, text, locale: getLocale() }),
    authorize: ({ contextId, requestId }) => platform.authorizeMarkdownPreviewDirectory({ contextId, requestId, locale: getLocale() }),
    release: assets => assets?.contextId
      ? platform.releaseMarkdownPreviewAssets({ contextId: assets.contextId, requestId: assets.requestId }) : Promise.resolve(),
  };
}

export function validMarkdownAssets(value, requestId) {
  return !!value && typeof value.contextId === 'string' && value.contextId.length > 0
    && value.requestId === requestId && (value.baseURL === null || typeof value.baseURL === 'string')
    && !!value.imageURLs && typeof value.imageURLs === 'object' && !Array.isArray(value.imageURLs)
    && Object.values(value.imageURLs).every(url => typeof url === 'string')
    && Array.isArray(value.imageSources) && value.imageSources.every(item => typeof item?.reference === 'string' && item.reference.length > 0
      && typeof item.url === 'string' && typeof item.isLocal === 'boolean')
    && new Set(value.imageSources.map(item => item.reference)).size === value.imageSources.length
    && Array.isArray(value.warnings) && value.warnings.every(item => typeof item?.reference === 'string' && typeof item.code === 'string')
    && typeof value.authorizationNeeded === 'boolean' && typeof value.cancelled === 'boolean';
}

const resourceKeys = {
  markdownPreviewMissing: 'app.markdown_image_missing', markdownPreviewPermissionDenied: 'app.markdown_image_permission_denied',
  markdownPreviewChanged: 'app.markdown_image_changed', markdownPreviewLink: 'app.markdown_image_link',
  markdownPreviewNotFile: 'app.markdown_image_not_file', markdownPreviewUnavailable: 'app.markdown_image_unavailable',
};
export const markdownResourceErrorKey = error => resourceKeys[error?.code] ?? 'app.markdown_image_unavailable';
