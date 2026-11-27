import { errorMessage, getLocale, t } from '../../i18n/zh-Hans.js';

const LONG_IMAGE_MAX_HEIGHT = 48000;
// Native codes for the original export messages without parameters.
const ORIGINAL_MESSAGES = {
  markdownLongImageEmpty: 'app.markdown_long_image_empty',
  markdownLongImageMissingOutput: 'app.markdown_long_image_missing_output',
};
const grouped = value => new Intl.NumberFormat(getLocale()).format(value);

// The text inside "Export failed: …" for a native or rendering error.
export function exportFailureMessage(error) {
  if (Object.hasOwn(ORIGINAL_MESSAGES, error?.code ?? '')) return t(ORIGINAL_MESSAGES[error.code]);
  if (error?.code === 'markdownLongImageTooTall') {
    return t('app.markdown_long_image_too_tall_placeholder', { height: grouped(Number(error.detail) || 0), limit: grouped(LONG_IMAGE_MAX_HEIGHT) });
  }
  if (error?.code === 'exportFailed' && error.detail) return error.detail;
  if (error instanceof Error) return error.message;
  return errorMessage(error);
}
