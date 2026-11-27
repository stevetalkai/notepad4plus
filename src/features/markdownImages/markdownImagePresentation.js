import { errorMessage } from '../../i18n/zh-Hans.js';

// Close to Foundation's file-style ByteCountFormatter used by the original.
export function markdownImageBytes(bytes) {
  const value = Math.max(0, Number(bytes) || 0);
  if (value < 1000) return `${value} B`;
  if (value < 1_000_000) return `${Math.round(value / 1000)} KB`;
  if (value < 1_000_000_000) return `${(value / 1_000_000).toFixed(1)} MB`;
  return `${(value / 1_000_000_000).toFixed(2)} GB`;
}

export function markdownImageDate(milliseconds, locale) {
  if (!Number.isFinite(milliseconds)) return '';
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(milliseconds));
  } catch { return ''; }
}

export function markdownImageErrorMessage(error) {
  return error?.code === 'markdownImageWriteFailed' || error?.code === 'markdownImagePermissionDenied'
    ? error.detail || errorMessage(error) : errorMessage(error);
}
