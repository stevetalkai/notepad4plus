import { desktop } from '../../platform/desktop.js';

// Fixed main AISettingsTabView / FreeAPIGuideSheet destinations.
export const AI_LINKS = Object.freeze({
  openAIKeys: 'https://platform.openai.com/api-keys',
  deepSeekKeys: 'https://platform.deepseek.com/api_keys',
  deepSeekPlatform: 'https://platform.deepseek.com/',
  zhipuInvite: 'https://www.bigmodel.cn/invite?icode=QY8n1Sbk8WXUGjrVgc1zOmczbXFgPRGIalpycrEwJ28%3D',
  openRouterKeys: 'https://openrouter.ai/keys',
});

export const openAILink = url => desktop.openMarkdownExternalURL({ url }).catch(() => {});

// Locale.current.regionCode == "CN" in the original.
export function inMainlandChina(languages = globalThis.navigator?.languages ?? []) {
  return languages.slice(0, 1).some(language => {
    try { return new Intl.Locale(language).region === 'CN'; } catch { return false; }
  });
}
