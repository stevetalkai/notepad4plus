import { t } from '../../i18n/zh-Hans.js';

export const XML_MARKER_OWNER = 'notepad-xml-validation';
export const MAX_XML_BYTES = 16 * 1024 * 1024;
export const XML_MODES = ['syntax', 'declaredDTD', 'xsd', 'dtd'];
const ERROR_KEYS = new Set(['too_large', 'unavailable', 'choose_rule', 'rule_too_large', 'read_failed',
  'timeout', 'too_many_errors', 'memory_cap', 'cancelled', 'restore_failed', 'store_read_failed', 'store_save_failed', 'store_changed']);

export function xmlValidationError(error) {
  const code = typeof error === 'string' ? error : error?.code;
  return t(`app.xml_validation_${ERROR_KEYS.has(code) ? code : 'transport_error'}`);
}

export function issueFileName(file) {
  if (!file) return '';
  try { const url = new URL(file); return decodeURIComponent(url.pathname.split('/').at(-1)) || file; }
  catch { return file.split(/[\\/]/u).at(-1) || file; }
}

export function localUnreadableResources(resources = []) {
  return resources.filter(resource => {
    if (!resource || typeof resource.url !== 'string' || resource.code === 'unsupported_url') return false;
    try { const url = new URL(resource.url); return url.protocol === 'file:'
      && (!url.hostname || url.hostname.toLowerCase() === 'localhost'); }
    catch { return !!resource.url && !/^[a-z][a-z\d+.-]*:/iu.test(resource.url) && !resource.url.startsWith('//'); }
  });
}

export function acceptXMLContext(value, modelId) {
  if (!value || value.modelId !== modelId || typeof value.sessionId !== 'string' || !value.sessionId
    || !XML_MODES.includes(value.mode) || !(value.ruleName === null || typeof value.ruleName === 'string')
    || !(value.restoreError === null || typeof value.restoreError === 'string')
    || !(value.warning === null || (typeof value.warning?.code === 'string'
      && typeof value.warning.detail === 'string'))) throw { code: 'worker_protocol' };
  return value;
}

export function acceptXMLStatus(value, request, runId = null) {
  if (!value || value.sessionId !== request.sessionId || value.requestId !== request.requestId
    || typeof value.runId !== 'string' || !value.runId || (runId && value.runId !== runId)
    || !['running', 'completed'].includes(value.phase)) throw { code: 'worker_protocol' };
  if (value.phase === 'running') { if (value.result !== null) throw { code: 'worker_protocol' }; return value; }
  const result = value.result;
  if (!result || typeof result.valid !== 'boolean' || !Array.isArray(result.issues) || result.issues.length > 100
    || !(result.errorCode === null || typeof result.errorCode === 'string') || !Array.isArray(result.unreadableResources)
    || result.unreadableResources.length > 20 || !result.issues.every(issue => issue
      && Number.isSafeInteger(issue.line) && issue.line >= 0 && Number.isSafeInteger(issue.column) && issue.column >= 0
      && typeof issue.message === 'string' && typeof issue.file === 'string' && typeof issue.isDocument === 'boolean')
    || !result.unreadableResources.every(resource => resource && typeof resource.url === 'string'
      && typeof resource.code === 'string')) throw { code: 'worker_protocol' };
  return value;
}
