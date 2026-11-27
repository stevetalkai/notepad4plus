import { t } from '../../i18n/zh-Hans.js';
import { markdownResourceErrorKey } from './markdownPreviewResources.js';

export function MarkdownPreviewMessages({ state, controller, disabled }) {
  const hasResources = state.resourceWarning || state.unreadableImages.length > 0;
  if (!state.error && !state.copyError && !state.linkError && !state.imageCopyError && !state.notice && !hasResources) return null;
  return <div className="markdown-preview-messages" role="status">
    {state.error && <p>{t('app.markdown_preview_error')}</p>}
    {state.copyError && <p>{t('app.markdown_copy_error')}</p>}
    {state.imageCopyError && <p>{t('app.markdown_preview_copy_image_failed')}</p>}
    {state.notice && <p>{t(state.notice.localizationKey, state.notice.params)}</p>}
    {state.linkError && <p>{t('app.markdown_open_link_error')}</p>}
    {hasResources && <>
      <p>{t('app.markdown_resource_warning')}</p>
      {state.resourceWarning && <p>{t(markdownResourceErrorKey(state.resourceWarning))}</p>}
      {state.unreadableImages.length > 0 && <ul>{state.unreadableImages.map((item, index) => <li key={`${index}:${item.reference}`}>
        <span>{item.reference}</span><span>{t(markdownResourceErrorKey(item))}</span>
      </li>)}</ul>}
      {state.authorizationNeeded && <button type="button" disabled={disabled || state.authorizing}
        onClick={controller.authorizeImages}>{t('app.markdown_authorize_images')}</button>}
    </>}
  </div>;
}
