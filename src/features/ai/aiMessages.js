// Fixed main AIModelCatalog display names and AIProviderError messages
// (AIProvider.swift 18-41, 154-163). The native side reports the error kind.
import { errorMessage, getLocale, t } from '../../i18n/zh-Hans.js';

export function providerName(id, locale = getLocale()) {
  switch (id) {
    case 'openAi': return 'OpenAI';
    case 'deepSeek': return 'DeepSeek';
    // The original always showed the Chinese brand name.
    case 'zhipu': return locale === 'zh-Hans' ? '智谱' : 'Zhipu';
    case 'openRouter': return 'OpenRouter';
    case 'anthropic': return 'Claude';
    default: return t('app.ai_error_current_provider');
  }
}

export function aiErrorMessage(error) {
  if (error?.code !== 'aiFailed') return error instanceof Error ? error.message : errorMessage(error);
  const provider = providerName(error.provider);
  const model = error.model || t('app.ai_error_current_model');
  switch (error.kind) {
    case 'missingApiKey': return t('app.ai_error_missing_key');
    case 'invalidUrl': return t('app.ai_error_invalid_url');
    case 'network': return t('app.ai_error_network', { detail: error.detail });
    case 'invalidApiKey': return t('app.ai_error_invalid_api_key_provider', { provider });
    case 'providerBusy': return t('app.ai_error_provider_busy', { provider, model });
    case 'rateLimited': return t('app.ai_error_rate_limited', { provider, model });
    case 'modelUnavailable': return t('app.ai_error_model_unavailable', { provider, model });
    case 'serviceUnavailable': return t('app.ai_error_service_unavailable', { provider });
    case 'emptyContent': return t('app.ai_error_empty_content', { provider, model });
    case 'http': return t('app.ai_error_http', { status: error.status, detail: error.body });
    case 'decoding': return t('app.ai_error_decode', { detail: error.detail });
    case 'cancelled': return t('app.ai_error_cancelled');
    case 'timedOut': return t('app.ai_chat_timeout_error', { seconds: error.seconds });
    case 'storage': return t('app.ai_error_storage', { detail: error.detail });
    case 'forbidden': return t('app.ai_unavailable_window');
    default: return errorMessage(error);
  }
}

export const isAICancelled = error => error?.code === 'aiFailed' && error.kind === 'cancelled';
