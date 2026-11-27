import test from 'node:test';
import assert from 'node:assert/strict';
import { buildScriptPrompt } from './scriptAssistant.js';
import { tForLocale } from '../../i18n/zh-Hans.js';

const en = (key, params) => tForLocale('en', key, params);
const zh = (key, params) => tForLocale('zh-Hans', key, params);

test('prompts come from the localized template with the purpose section', () => {
  const english = buildScriptPrompt(' strip blanks ', 'create', en);
  assert.match(english, /^You are the JS scripting assistant for notePad\+\+\+\+\./);
  assert.match(english, /User goal:\nScript Purpose：Generate New Content\nThis task is to create a script/);
  assert.match(english, /Script Goal：\nstrip blanks\n\nReturn a complete runnable script now\.$/);
  assert.match(buildScriptPrompt('', 'review', zh), /脚本目的：审核[\s\S]*（请在此处填写你的脚本目的）/);
});
